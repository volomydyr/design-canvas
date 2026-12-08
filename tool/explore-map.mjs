#!/usr/bin/env node
/**
 * design-canvas — the question map: what an exploration has to answer, written before anything is drawn.
 *
 *   node <skill>/tool/explore-map.mjs --canvas <slug> --start [--references <folder>]   the first command of an exploration:
 *                                     the evidence folder made, the person's reference pictures copied into it with one sheet per
 *                                     reference product, and the card printed (explore-brief.mjs `cardText`): every command in order,
 *                                     the shape of directions.json with an example that passes, this stack's look contract, base.md
 *   node <skill>/tool/explore-map.mjs --canvas <slug> --base-ready            the groundwork's code is finished: recorded for the
 *                                     builders' explore-look.mjs, which waits for it
 *   node <skill>/tool/explore-map.mjs --canvas <slug> --check                 is the map whole and true to the code
 *   node <skill>/tool/explore-map.mjs --canvas <slug> --print                 the text that goes to the reviewer in chat: each option
 *                                     in two or three lines from its requirement plan
 *   node <skill>/tool/explore-map.mjs --canvas <slug> --plan <question>/<n>   one option's whole requirement plan, for when the
 *                                     reviewer asks to see it (n is its number or its option file's name)
 *   node <skill>/tool/explore-map.mjs --canvas <slug> --from-directions       each page's plan entries written into the map from
 *                                     project/explore/<slug>/directions.json, one plan per direction (directions.mjs), then --check
 *   node <skill>/tool/explore-map.mjs --canvas <slug> --go                    the go to the plan --print checked and printed, recorded
 *                                     right after it in the same turn, with no reply awaited (explore-go.mjs); it writes the option
 *                                     files (a plain app's look switches; on a React stack a starter per direction and page that
 *                                     passes the save check, explore-brief.mjs `starterFiles`), and on a React stack it is refused
 *                                     while no saved font draws a character the product shows that a new look's font has not
 *   node <skill>/tool/explore-map.mjs --canvas <slug> --brief <direction>     the whole prompt for the helper that builds one
 *                                     direction (explore-brief.mjs), once the go is recorded
 *   node <skill>/tool/explore-map.mjs --canvas <slug> --ask-references    prints the question for the reviewer and records it was asked
 *   node <skill>/tool/explore-map.mjs --canvas <slug> --no-references     refused: an exploration starts only from reference pictures
 *   node <skill>/tool/explore-map.mjs --canvas <slug> --beside <direction>    per page, the built screen beside its reference
 *                                     pictures, in evidence/<slug>/built/<direction>/beside-<page>.jpg (beside.mjs)
 *   node <skill>/tool/explore-map.mjs --canvas <slug> --next-round <question> --keep <option ids or numbers | none> [--restore <ids>] --options <n> [--asked-for-more]
 *                                     the next round of one panel: the options not kept are set aside under design-canvas/rounds/,
 *                                     the round counts up and the panel's option count is set; with no verdict on the panel,
 *                                     --from-chat "<why>" lets options go on what the reviewer decided in the chat
 *   node <skill>/tool/explore-map.mjs --canvas <slug> --remove <question>     a panel whose every option was disliked, or that the
 *                                     reviewer's words remove: the question leaves the map, its files go aside under
 *                                     design-canvas/rounds/, and the notes and likes on its frames are listed (they leave with it at
 *                                     the next capture)
 *   node <skill>/tool/explore-map.mjs --canvas <slug> --remove-frame <frame>[,<frame>]   exploration frames the reviewer's words
 *                                     remove: recorded, and the notes and likes on them listed (they leave with the frames at the
 *                                     next capture once the frames are out of the declaration)
 *   node <skill>/tool/explore-map.mjs --canvas <slug> --ask-join <canvas> [--join-project <root>]   an existing canvas named to
 *                                     the reviewer: prints the question and records it was asked; --join <canvas> records their yes
 *                                     (only after a message they typed). Without that yes an exploration keeps its own canvas
 *   node <skill>/tool/explore-map.mjs --canvas <slug> --done                  the steps that fold the liked designs into the app and
 *                                     retire the exploration
 *   node <skill>/tool/explore-map.mjs --canvas <slug> --retire [--remove-canvas]   a decided exploration: its options, map and
 *                                     generated panels set aside under design-canvas/rounds/, the option registry written without
 *                                     them; --remove-canvas sets aside a canvas that held only the exploration
 *
 * The map lives at design-canvas/project/explore/<slug>/map.json. A feature is split into its questions, one panel each: the
 * screen and the question, today's same surface (`today`: the real screen the options are drawn inside, always photographed as
 * the original every option's switch flips to; one in another app only with `compare: true`), the real screens shown around the options for the whole picture (`context`), what
 * exists and is reused as it is (`reuse`), every state each option has to show, and each option's requirement plan (`plan`: the
 * idea, how it differs, the screen top to bottom, its states, the product parts it reuses, its references and its named look). A state is either produced by today's code
 * (`source: "<file>:<line>"`, checked to exist) or marked `new: true`, so a state no code produces is never drawn as if the
 * product had it.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { directionKind, kindProblems } from "./direction-kind.mjs";
import { recordHandOver } from "./design-skill-guard.mjs";
import { byDirection, directionsFile, lookOptionText, mapWithPlans, optionFilePlan, plansFromDirections, readDirections, writeOptionFiles } from "./directions.mjs";
import { assetsBriefText, baseFile, baseText, briefText, cardText, copyReferences, deviceLine, holdsFill, impeccableFolder, pictureUse, referenceKindProblems, referenceProducts, referenceSeenProblems, referencePictures, sheetGroups, starterFiles, starterLooks, startsOptions, writeSheets } from "./explore-brief.mjs";
import { clockLine, extendGo, goProblem, NO_REFERENCES_REFUSAL, noneRefusal, recordAsked, recordBaseReady, recordClockStart, recordGo, recordPrinted, referencesFolder, REFERENCES_QUESTION } from "./explore-go.mjs";
import { DEVICE_VIEWPORTS } from "./explore-pages.mjs";
import { networkKey, parseNetwork } from "./network.mjs";
import { coreFile, projectFrom, toolCommand } from "./project-root.mjs";
import { APP_NAME, readSettingsSafe } from "./project-settings.mjs";
import { platformOf } from "./stack.mjs";
import { describeStep, parseSteps } from "./steps.mjs";

const ID = /^[a-z0-9][a-z0-9-]*$/;

/** Today's option files: `<n>-<name>.tsx` directly in a question's folder, the id the name without its extension, the React registry. */
export const TODAY_OPTION = { ext: ".tsx", file: (n, name) => `${n}-${name}.tsx`, pattern: /^\d+-[a-z0-9-]+\.tsx$/, idOf: (file) => path.basename(file, ".tsx"), registry: null };

/* The adapter registry (tool/platforms/). A copy of the tool folder without its subfolders, as some tests run the tools from,
   reads every project as today's code path: a web app can slot, a phone app cannot, options are today's. */
const platforms = await import("./platforms/index.mjs").catch((error) => {
  if (error?.code === "ERR_MODULE_NOT_FOUND" && String(error.message).includes("platforms/index.mjs")) return null;
  throw error;
});
const defaultsOf = (platform) => platforms?.defaultsFor(platform) ?? { capabilities: { slot: platform === "web" }, option: TODAY_OPTION };

/** The project's adapter (`adapterFor` in tool/platforms/index.mjs), or its platform's defaults when there is none to load. */
export async function loadAdapter(root) {
  return adapterOrDefaults(root, platforms ? await platforms.adapterFor(root) : null);
}
/** The option record of an adapter (`adapterFor`), today's when none is given. */
export const optionRecordOf = (adapter) => adapter?.option ?? TODAY_OPTION;
/** An option file's id (`<n>-<name>`), by the option record. */
export const optionIdOf = (file, option = TODAY_OPTION) => (option.idOf ?? TODAY_OPTION.idOf)(file);
/** The number an option file's name starts with, as text (`1` of `1-grouped.tsx` and of `1_grouped.dart`). */
const optionNumber = (file) => /^\d+/.exec(path.basename(file))?.[0] ?? null;

/**
 * The project's adapter as far as a reader that was handed none can know it: the one given (`adapterFor`), else the detection
 * record with its platform's defaults, which is what every project does until its platform's adapter file exists.
 */
export function adapterOrDefaults(root, adapter) {
  if (adapter) return adapter;
  const found = (root && platformOf(root)) || { platform: "web", stack: null, expoRouter: false };
  return { ...found, ...defaultsOf(found.platform) };
}

/**
 * How a project's slot is written: "jsx" (today's CanvasSlot lines, React and React Native), "vue", "svelte", "angular", "dom"
 * (no lines: the map's `at` names the element on the running page), or the phone platform's language ("swift", "kotlin",
 * "dart"). A web project reads its stack's form only once its adapter file exists: with none, it is today's JSX.
 */
export function slotKindOf(adapter) {
  if (!adapter || adapter.platform === "web") return adapter?.file ? (adapter.stack?.slot ?? "jsx") : "jsx";
  return { "react-native": "jsx", ios: "swift", android: "kotlin", flutter: "dart" }[adapter.platform] ?? "jsx";
}

/* A phone platform's screens, in words: "a React Native screen", "an iPhone screen". */
const SCREEN_OF = { "react-native": "a React Native screen", ios: "an iPhone screen", android: "an Android screen", flutter: "a Flutter screen" };
/* Who photographs a phone platform's frames, in the refusal of a question on another device. */
const PHOTOGRAPHED = {
  "react-native": "a React Native app is photographed in the iPhone simulator",
  ios: "an iPhone app is photographed on the phone",
  android: "an Android app is photographed on the phone",
  flutter: "a Flutter app is photographed on the phone",
};
/** Whether the settings name a tablet for the phone canvases: the simulator's or the emulator's `devices.tablet`. */
const namesTablet = (settings) => Boolean(settings?.simulator?.devices?.tablet || settings?.emulator?.devices?.tablet);
/* A context screen's id starts with a letter, so its frame id never meets an option's (`<question>-<n>-<name>`). */
const CONTEXT_ID = /^[a-z][a-z0-9-]*$/;

export const mapFile = (canvasDir, slug) => path.join(canvasDir, "project", "explore", slug, "map.json");
/** The option registry, project-relative: it imports every option file, and the slot adapter every frame reaches imports it. */
export const OPTION_REGISTRY = "design-canvas/generated/explore.tsx";

/**
 * The map as JSON, or `{ error }`. Every place the map names code by something that survives edits (a `slot` or a state's
 * `source` written as `<file>#<function>` or `<file>@<anchor text>`) reads, in memory, as the `<file>:<line>` it stands for
 * now, so every reader of the map sees lines; `durableMap` gives the written forms back before the map is written.
 */
export function readMap(canvasDir, slug) {
  const file = mapFile(canvasDir, slug);
  if (!existsSync(file)) return { error: `no question map at ${path.relative(path.dirname(canvasDir), file)}: write it first (see references/declaration.md, "The question map")` };
  let map;
  try {
    map = JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    return { error: `the question map is not valid JSON: ${error.message}` };
  }
  return { map: resolveMapRefs(map, path.dirname(canvasDir)), file };
}

/* ------------------------------------------------------------------ code named by what survives an edit */

/*
 * A map names code in three forms. `<file>#<name>` is the line that defines a function, method, class or constant of that name.
 * `<file>@<text>` is the first line holding that text: an anchor comment written for the purpose (`// design-canvas:anchor budget`)
 * or a selector as the code writes it (`id="main"`). Both survive any edit that keeps the name or the text. `<file>:<line>` is a
 * line, as older maps have it; an edit above it moves it, and the check follows the code it held (`staleLineProblems`).
 */
const LINE_REF = /^(.+):(\d+)$/;
const NAME_REF = /^([^#@]+)#([A-Za-z_$][\w$]*)$/;
const ANCHOR_REF = /^([^#@]+)@(.+)$/;
/** The written form of a value read from a name or an anchor, kept beside it in memory; never written to the map. */
export const WRITTEN_REF = Symbol("written-ref");

const escapeRe = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** The ways a name is defined across stacks: a function, method, class, constant or field, in JS, TS, Swift, Kotlin, Dart, Python. */
const definitionRe = (name) =>
  new RegExp(
    `(?:\\b(?:function\\*?|class|def|func|fun|struct|enum|interface|type)\\s+${escapeRe(name)}\\b)|` +
      `(?:\\b(?:const|let|var|val)\\s+${escapeRe(name)}\\s*[=:])|` +
      `(?:^\\s*(?:(?:export|default|async|static|public|private|protected|override|get|set)\\s+)*${escapeRe(name)}\\s*(?:\\([^)]*\\)\\s*(?::[^{]*)?\\{|[:=]\\s*(?:async\\s+)?(?:function\\b|\\([^)]*\\)\\s*=>|[A-Za-z_$][\\w$]*\\s*=>)))`,
  );

/** The lines of a project file, or null. */
const fileLines = (root, file) => {
  try {
    return readFileSync(path.join(root, file), "utf8").split("\n");
  } catch {
    return null;
  }
};

/** Whether a value is a plain `<file>:<line>`, the one form an edit can move. */
export const isLineRef = (value) => typeof value === "string" && LINE_REF.test(value) && !NAME_REF.test(value) && !ANCHOR_REF.test(value);

/**
 * Where a named place in the code is now: `{ file, line, form }` with `form` "line", "name" or "anchor", or `{ problem }` when the
 * file or the name is not there. A name or an anchor found at several lines reads as the first and says so in `note`.
 */
export function resolveRef(root, value) {
  const text = String(value ?? "");
  const named = NAME_REF.exec(text);
  const anchored = named ? null : ANCHOR_REF.exec(text);
  if (!named && !anchored) {
    const match = LINE_REF.exec(text);
    if (!match) return { problem: `"${text}" names no code: write <file>#<function>, <file>@<anchor text> or <file>:<line>` };
    return { file: match[1], line: Number(match[2]), form: "line" };
  }
  const [, file, what] = named ?? anchored;
  const lines = fileLines(root, file);
  if (!lines) return { problem: `${file} does not exist` };
  const pattern = named ? definitionRe(what) : null;
  const found = lines.map((line, k) => ((pattern ? pattern.test(line) : line.includes(what)) ? k + 1 : null)).filter(Boolean);
  if (found.length === 0)
    return { problem: named ? `${file} defines nothing called ${what}: name a function, method, class or constant the file defines` : `no line of ${file} holds "${what}": write the anchor's text as the file holds it` };
  return {
    file,
    line: found[0],
    form: named ? "name" : "anchor",
    ...(found.length > 1 ? { note: `"${text}" is at ${found.length} lines of ${file} (${found.slice(0, 5).join(", ")}${found.length > 5 ? ", ..." : ""}): the first is read; a longer anchor names one` } : {}),
  };
}

/** Each object of the map that names code, with the key it names it under: every question's `slot`, every state's `source`. */
function refHolders(map) {
  const out = [];
  for (const question of [...(Array.isArray(map?.questions) ? map.questions : []), ...(Array.isArray(map?.later) ? map.later : [])]) {
    if (!question || typeof question !== "object") continue;
    if (typeof question.slot === "string") out.push({ holder: question, key: "slot" });
    for (const state of Array.isArray(question.states) ? question.states : []) if (state && typeof state === "object" && typeof state.source === "string") out.push({ holder: state, key: "source" });
  }
  return out;
}

/** The map with every name or anchor read as the `<file>:<line>` it is at now; one that cannot be found stays as written. */
export function resolveMapRefs(map, root) {
  for (const { holder, key } of refHolders(map)) {
    const written = holder[key];
    if (isLineRef(written)) continue;
    const at = resolveRef(root, written);
    if (at.problem) continue;
    holder[key] = `${at.file}:${at.line}`;
    holder[WRITTEN_REF] = { ...(holder[WRITTEN_REF] ?? {}), [key]: { written, read: holder[key] } };
  }
  return map;
}

/** A copy of the map to write: each value read from a name or an anchor, and unchanged since, goes back to its written form. */
export function durableMap(map) {
  const copy = JSON.parse(JSON.stringify(map));
  const from = refHolders(map);
  const to = refHolders(copy);
  for (const [at, { holder, key }] of from.entries()) {
    const kept = holder[WRITTEN_REF]?.[key];
    if (kept && holder[key] === kept.read && to[at]) to[at].holder[key] = kept.written;
  }
  return copy;
}

/** A named place that exists in the project, or why not. */
function sourceProblem(root, source) {
  const at = resolveRef(root, source);
  if (at.problem) return at.problem;
  if (at.form !== "line") return null;
  const lines = fileLines(root, at.file);
  if (!lines) return `${at.file} does not exist`;
  if (at.line < 1 || at.line > lines.length) return `${at.file} has ${lines.length} lines, not ${at.line}`;
  if (lines[at.line - 1].trim() === "") return `${source} is an empty line, so it shows no code that produces the state`;
  return null;
}

/* ------------------------------------------------------------------ what the agent saw on each screen's sheet */

/*
 * After a round's capture, each screen gets a sheet with today beside every option at one scale (the round writes it). The round is
 * ready only when the agent has written, per option, after that sheet exists, what a person sees first and how the structure
 * differs from today, in `design-canvas/project/explore/<slug>/seen.json`:
 *
 *   { "<question>/<option id>": { "first": "<what a person sees first>", "differs": "<how its structure differs from today>" } }
 *
 * A line is stale once its option's picture changes: the round keeps the picture each accepted line was written for.
 */
export const seenFile = (canvasDir, slug) => path.join(canvasDir, "project", "explore", slug, "seen.json");
export const seenRecordFile = (canvasDir, slug) => path.join(canvasDir, "rounds", slug, "seen-accepted.json");
export const roundStateFile = (canvasDir, slug) => path.join(canvasDir, "rounds", slug, "round-state.json");
/** The fewest words each line holds: one look at a real direction gives that much, a guess gives less. */
export const SEEN_WORDS = { first: 6, differs: 8 };

const readJsonOr = (file, fallback) => {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return fallback;
  }
};

/**
 * What still has to be written after the sheets: `{ problems, accepted }`. `state` is the round's record (`round-state.json`):
 * `{ sheetsAt, options: [{ key, screen, label, picture }] }` (`picture` the hash of the option's picture now). Lines are refused
 * when missing, too short, written before the sheets, the same as a sibling's, or kept unchanged from a picture that has changed.
 */
export function seenProblems({ canvasDir, slug, state }) {
  const problems = [];
  const file = seenFile(canvasDir, slug);
  const lines = readJsonOr(file, null);
  const accepted = readJsonOr(seenRecordFile(canvasDir, slug), {});
  const where = path.relative(path.dirname(canvasDir), file);
  if (!state?.options?.length) return { problems, accepted };
  if (!lines) {
    problems.push(`nothing is written in ${where} yet: look at each screen's sheet, then write for every option what a person sees first and how its structure differs from today`);
    return { problems, accepted };
  }
  let written = 0;
  try {
    written = statSync(file).mtimeMs;
  } catch {
    written = 0;
  }
  if (state.sheetsAt && written < state.sheetsAt)
    problems.push(`${where} was written before this round's sheets: look at the sheets (${(state.sheets ?? []).join(", ")}), then write it again from what they show`);
  const byScreen = new Map();
  for (const one of state.options) {
    const line = lines[one.key];
    const name = `${one.screen} in option ${one.label}`;
    if (!line || typeof line !== "object") {
      problems.push(`${name}: no line in ${where} ("${one.key}": { "first", "differs" })`);
      continue;
    }
    for (const [field, floor] of Object.entries(SEEN_WORDS))
      if (wordsOf(line[field]).length < floor)
        problems.push(`${name}: "${field}" says ${wordsOf(line[field]).length} words: ${field === "first" ? "say what a person sees first on this option's screen" : "say how this option's structure differs from today's screen"}, in at least ${floor} words`);
    const before = accepted[one.key];
    if (before && before.picture !== one.picture && squeezed(before.first) === squeezed(line.first) && squeezed(before.differs) === squeezed(line.differs))
      problems.push(`${name}: its picture changed since its line was written: look at the new sheet and write the line again`);
    const siblings = byScreen.get(one.screen) ?? [];
    for (const other of siblings)
      if (overlap(other.line.differs, line.differs) >= SAME_WORDS)
        problems.push(`${name}: "differs" says what option ${other.label}'s says: write what you see differ on this one`);
    siblings.push({ label: one.label, line });
    byScreen.set(one.screen, siblings);
  }
  /* Every reference an option cites gets its own line: where on the option's picture what it lends shows. */
  problems.push(...referenceSeenProblems({ canvasDir, slug, state, lines }));
  return { problems, accepted };
}

/** Keep the accepted lines with the picture each was written for. */
export function acceptSeen({ canvasDir, slug, state, map = null }) {
  const lines = readJsonOr(seenFile(canvasDir, slug), {});
  const record = {};
  for (const one of state?.options ?? []) if (lines[one.key]) record[one.key] = { picture: one.picture, first: lines[one.key].first, differs: lines[one.key].differs };
  mkdirSync(path.dirname(seenRecordFile(canvasDir, slug)), { recursive: true });
  writeFileSync(seenRecordFile(canvasDir, slug), `${JSON.stringify(record, null, 2)}\n`);
  /* A round ready for review is handed to the reviewer: from here on a direction that passed its look is closed to its builder. */
  if (state?.passed) {
    recordHandOver({ canvasDir, slug });
    /* The one link the hand-over gives and the mod's Open goes to; a part of an exploration built in parts names its place and
       the pages it drew, so the mod's row offers it while the next part builds. */
    try {
      const stage = map ? partOf(map) : null;
      mkdirSync(path.dirname(roundLinkFile(canvasDir, slug)), { recursive: true });
      writeFileSync(roundLinkFile(canvasDir, slug), `${JSON.stringify({ at: new Date().toISOString(), hash: state.hash ?? null, ...(stage ? { part: stage.part, of: stage.of, pages: (map.questions ?? []).map((one) => one.id) } : {}) })}\n`);
    } catch {
      /* Open then goes to the canvas itself. */
    }
  }
}

/* ------------------------------------------------------------------ the lines the map names, kept as they were */

/** Where the map's named lines are kept as they read when the map last passed its check. */
export const lineRecordFile = (canvasDir, slug) => path.join(canvasDir, "rounds", `explore-${slug}.lines.json`);

/**
 * Every plain `<file>:<line>` the map names (a question's `slot`, a state's `source`, on the pages drawn now and the pages kept for
 * later rounds), with where it is named, a short name for a moved line, and `set`, which writes a new value into a map of the same
 * shape at the same place. A value read from a function or an anchor is not one: it never drifts.
 */
function namedLines(map) {
  const out = [];
  for (const list of ["questions", "later"])
    for (const [q, question] of (Array.isArray(map?.[list]) ? map[list] : []).entries()) {
      if (isLineRef(question?.slot) && !question[WRITTEN_REF]?.slot)
        out.push({ where: `question ${question.id}: "slot"`, short: `${question.id} slot`, value: question.slot, set: (into, value) => (into[list][q].slot = value) });
      for (const [s, state] of (Array.isArray(question?.states) ? question.states : []).entries())
        if (isLineRef(state?.source) && !state[WRITTEN_REF]?.source)
          out.push({ where: `question ${question.id}, state ${state.id}: "source"`, short: `${question.id} ${state.id} source`, value: state.source, set: (into, value) => (into[list][q].states[s].source = value) });
    }
  return out;
}

/** The text of `<file>:<line>` in the project, trimmed, or null when there is no such line. */
function lineText(root, value) {
  const match = LINE_REF.exec(String(value));
  if (!match) return null;
  return fileLines(root, match[1])?.[Number(match[2]) - 1]?.trim() ?? null;
}

/** The function, method or class a line sits in: the nearest definition at or above it, as `<file>#<name>`, or null. */
export function enclosingName(root, value) {
  const match = LINE_REF.exec(String(value));
  const lines = match ? fileLines(root, match[1]) : null;
  if (!lines) return null;
  const DEF = /(?:\b(?:function\*?|class|def|func|fun|struct)\s+([A-Za-z_$][\w$]*))|(?:\b(?:const|let|var|val)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s+)?(?:function\b|\([^)]*\)\s*=>|[A-Za-z_$][\w$]*\s*=>))/;
  for (let k = Math.min(Number(match[2]), lines.length) - 1; k >= 0; k -= 1) {
    const found = DEF.exec(lines[k]);
    if (found) return `${match[1]}#${found[1] ?? found[2]}`;
  }
  return null;
}

/**
 * The plain lines the map names whose code moved since the map last passed its check. Line drift is never a refusal: each moved
 * value follows its code to where it is now (the nearest line holding it, when several do), in map.json when the map is on disk
 * and in `map` itself, one line printed per moved value, with the function it sits in as the form that never needs this again.
 * Code that is gone from the file is a note (the line may have been rewritten in place), and the record takes the line as it is now.
 * Returns `{ problems, notes, moved }`; `problems` stays empty and is kept for its callers.
 */
export function staleLineProblems({ root, canvasDir, slug, map }) {
  const problems = [];
  const notes = [];
  const moves = [];
  let record = {};
  try {
    record = JSON.parse(readFileSync(lineRecordFile(canvasDir, slug), "utf8")) ?? {};
  } catch {
    return { problems, notes };
  }
  const onDisk = existsSync(mapFile(canvasDir, slug));
  const quote = (text) => `"${text.length > 60 ? `${text.slice(0, 57)}...` : text}"`;
  for (const { where, short, value, set } of namedLines(map)) {
    const was = record[value];
    const now = lineText(root, value);
    if (typeof was !== "string" || now === null || now === was) continue;
    const [, file, at] = LINE_REF.exec(value);
    const lines = fileLines(root, file);
    if (!lines) continue;
    const held = lines.map((line, k) => (line.trim() === was ? k + 1 : null)).filter(Boolean);
    if (held.length === 0) {
      notes.push(`${where} ${value} no longer holds ${quote(was)} (it holds ${quote(now)}): make sure it still names the code the map means`);
      continue;
    }
    /* Several lines hold the same code (a closing brace, say): the one nearest the old line is the likeliest to be it. */
    const nearest = held.reduce((best, line) => (Math.abs(line - Number(at)) < Math.abs(best - Number(at)) ? line : best), held[0]);
    moves.push({ short, value, next: `${file}:${nearest}`, set, several: held.length > 1 });
  }
  if (moves.length && onDisk) {
    /* The file is read again so only the moved values change in it, whatever else the caller holds in memory. */
    const file = mapFile(canvasDir, slug);
    const onFile = JSON.parse(readFileSync(file, "utf8"));
    for (const one of moves) {
      try {
        one.set(onFile, one.next);
      } catch {
        /* The file's map no longer has this place: the value in memory is still moved. */
      }
    }
    writeFileSync(file, `${JSON.stringify(onFile, null, 2)}\n`);
  }
  for (const one of moves) one.set(map, one.next);
  const movedLines = moves.map((one) => {
    const name = enclosingName(root, one.next);
    return (
      `moved ${one.short}: ${one.value} to :${one.next.split(":").at(-1)}` +
      `${one.several ? " (the nearest of the lines holding that code)" : ""}` +
      `${name ? `; "${name}" names it by its function and never moves` : ""}`
    );
  });
  for (const line of movedLines) console.log(line);
  return { problems, notes, moved: movedLines };
}

/** Keep the map's plain named lines as they read now, once the map passed its check. */
export function recordLines({ root, canvasDir, slug, map }) {
  const record = {};
  for (const { value } of namedLines(map)) {
    const text = lineText(root, value);
    if (text !== null) record[value] = text;
  }
  mkdirSync(path.dirname(lineRecordFile(canvasDir, slug)), { recursive: true });
  writeFileSync(lineRecordFile(canvasDir, slug), `${JSON.stringify(record, null, 2)}\n`);
}

/* The ways a foldable phone is folded, as the device capture reads them (`FOLDS` in capture-device.mjs, which imports this file). */
const FOLDS = ["folded", "unfolded"];

/* The devices a question may be drawn on beside the desktop, the default: its frames are filed under that device's tab. */
const QUESTION_DEVICES = ["tablet", "phone"];
/* Sizes that are a device's whatever the canvases declare: the explorer's (`DEVICE_VIEWPORTS`), a tablet held upright, and the
   phone a React Native canvas is drawn at (explore-round.mjs). */
const DEVICE_SIZES = [
  ...QUESTION_DEVICES.map((device) => ({ device, ...DEVICE_VIEWPORTS[device] })),
  { device: "tablet", w: 768, h: 1024 },
  { device: "phone", w: 402, h: 874 },
];

/**
 * The size a question's frames are drawn at: its own `viewport`, else, on a question naming a device, that device's size as the
 * project's canvases declare it (`devices`, from `declaredDevices`), else the explorer's. Null leaves the canvas's size.
 */
export function questionViewport(question, devices = {}) {
  if (question?.viewport) return question.viewport;
  const device = question?.device;
  if (!QUESTION_DEVICES.includes(device)) return null;
  /* A device entry with no size of its own (settings that only say touch, say) is no size: the device's default. */
  const declared = devices?.[device];
  return Number.isInteger(declared?.w) && Number.isInteger(declared?.h) ? { w: declared.w, h: declared.h } : DEVICE_VIEWPORTS[device];
}

/** The device whose size `viewport` is (a declared size, or one of `DEVICE_SIZES`), or null. */
function deviceOfSize(viewport, devices = {}) {
  const declared = QUESTION_DEVICES.filter((device) => devices?.[device]?.w && devices?.[device]?.h).map((device) => ({ device, ...devices[device] }));
  return [...declared, ...DEVICE_SIZES].find((one) => one.w === viewport.w && one.h === viewport.h)?.device ?? null;
}

/**
 * Each device's size as this project's canvases declare it (`devices` on a declaration): the canvas of `slug` first, else the
 * first canvas that declares the device, as the explorer picks it (`devicePlan` in explore-pages.mjs). Empty when nothing
 * declares one or the declaration does not load.
 */
export async function declaredDevices(canvasDir, slug) {
  try {
    const { loadDeclarations, slugsOf } = await import("./declarations.mjs");
    const loaded = await loadDeclarations(canvasDir);
    const all = slugsOf(loaded).map((one) => ({ slug: one, devices: (loaded.registry ? loaded.registry[one] : loaded.bare)?.devices ?? {} }));
    const ordered = [...all.filter((one) => one.slug === slug), ...all.filter((one) => one.slug !== slug)];
    const sizes = {};
    for (const device of QUESTION_DEVICES) {
      const size = ordered.map((one) => one.devices[device]).find((one) => Number.isInteger(one?.w) && Number.isInteger(one?.h));
      if (size) sizes[device] = { w: size.w, h: size.h };
    }
    return sizes;
  } catch {
    return {};
  }
}

/** A missing title, note or label would draw an unnamed section or frame. */
const missing = (text, where) => (typeof text === "string" && text.trim() ? [] : [`${where} is empty, and every one of these has to say something`]);

/**
 * Every reason the map cannot be built from, as lines. An empty list means it can go to the reviewer. `apps` is the other apps of
 * design-canvas/settings.json (read from the project when left out), `devices` each device's declared size (`declaredDevices`).
 * `adapter` is the project's (`adapterFor`): what its platform can do (`capabilities.slot`) and how its slot is written; left
 * out, the platform's defaults. `settings` is design-canvas/settings.json, read from the project when left out and needed.
 */
export function mapProblems(map, { root, slug, apps, devices = {}, adapter, settings }) {
  const problems = [];
  const say = (line) => problems.push(line);
  if (!map || typeof map !== "object") return ["the map is not an object"];
  for (const line of kindProblems(map)) say(line);
  const platform = adapterOrDefaults(root, adapter);
  const native = platform.platform !== "web";
  const canSlot = platform.capabilities?.slot !== false;
  const slotKind = slotKindOf(platform);
  let tablet;
  const tabletNamed = () => (tablet ??= namesTablet(settings ?? readSettingsSafe(path.join(root, "design-canvas")).settings));
  if (map.canvas !== slug) say(`"canvas" is ${JSON.stringify(map.canvas)}, but this map is the one for "${slug}"`);
  for (const line of missing(map.title, "the map's title")) say(line);
  for (const line of missing(map.note, "the map's note")) say(line);
  if (map.rounds !== undefined && !ROUNDS.includes(map.rounds))
    say(`"rounds" is ${JSON.stringify(map.rounds)}: it is "all" (every confirmed page before one hand-over) or "parts" (the main page first, then the rest), the reviewer's pick`);
  if (map.verdictsFrom !== undefined) {
    const link = map.verdictsFrom;
    if (!link || typeof link.project !== "string" || !link.project.trim() || !ID.test(link.canvas ?? ""))
      say(`"verdictsFrom" is { "project": "<the root of the project whose canvas photographs these options>", "canvas": "<that canvas's slug>" }`);
    else if (!existsSync(path.join(path.resolve(root, link.project), "design-canvas")))
      say(`"verdictsFrom": ${link.project} holds no design-canvas/ folder: name the root of the project whose canvas photographs these options`);
  }
  if (!Array.isArray(map.questions) || map.questions.length === 0) {
    say("no questions: a map holds every question the exploration answers, one panel each");
    return problems;
  }
  const ids = new Set();
  for (const [at, question] of map.questions.entries()) {
    const where = `question ${question?.id ?? at + 1}`;
    if (!question || typeof question !== "object") {
      say(`${where} is not an object`);
      continue;
    }
    if (!ID.test(question.id ?? "")) say(`${where}: "id" must be lowercase letters, digits and dashes`);
    else if (ids.has(question.id)) say(`${where}: the id is used twice`);
    ids.add(question.id);
    /* A panel is headed by its surface alone: two questions with one surface would read as one section twice. */
    const surface = String(question.surface ?? "").trim().toLowerCase();
    const twin = map.questions.slice(0, at).find((one) => String(one?.surface ?? "").trim().toLowerCase() === surface);
    if (twin && twin.fold && question.fold && twin.fold !== question.fold)
      say(`${where}: the same "surface" as question ${twin.id}, its other fold, so their frames would read as one page twice: name the fold in each surface ("Library, Unfolded" and "Library, Folded")`);
    else if (twin) say(`${where}: the same "surface" as question ${twin.id}, so their panels would read as one section twice: name the part of the screen each one is about ("Camera Shutter", "Camera Flash Control"), or make them one question`);
    for (const line of missing(question.surface, `${where}: "surface"`)) say(line);
    for (const line of missing(question.title, `${where}: "title"`)) say(line);
    for (const line of missing(question.note, `${where}: "note"`)) say(line);
    if (question.viewport !== undefined && !(Number.isInteger(question.viewport?.w) && Number.isInteger(question.viewport?.h) && question.viewport.w >= 320 && question.viewport.h >= 200))
      say(`${where}: "viewport" is { "w": <width>, "h": <height> } in whole pixels, at least 320 by 200: the size of the surface the question is about`);
    /* A question belongs to one device, and every frame it makes lands on that device's tab. A device's size on a question that
       names none would be filed under Desktop, so it is refused with the fix; "desktop" said outright keeps such a size there. */
    if (question.device !== undefined && !["desktop", ...QUESTION_DEVICES].includes(question.device))
      say(`${where}: "device" is "tablet" or "phone", the tab the question's frames are filed under (a question with no device is a desktop question)`);
    else if (native) {
      /* A phone app's frames come from its device: a tablet question only once the settings name a tablet to draw it on. */
      if (question.device !== undefined && question.device !== "phone" && !(question.device === "tablet" && tabletNamed())) {
        const [key, id] = platform.platform === "android" ? ["emulator", "<AVD name>"] : ["simulator", "<udid>"];
        say(
          `${where}: ${PHOTOGRAPHED[platform.platform] ?? PHOTOGRAPHED["react-native"]}, so its questions are phone questions: take "device" out, ` +
            `or name a tablet in design-canvas/settings.json ("${key}": { "devices": { "tablet": "${id}" } }) to draw a tablet question on it`,
        );
      }
    } else if (question.device === undefined && Number.isInteger(question.viewport?.w) && Number.isInteger(question.viewport?.h)) {
      const sized = deviceOfSize(question.viewport, devices);
      if (sized)
        say(
          `${where}: "viewport" ${question.viewport.w} by ${question.viewport.h} is a ${sized}'s size, but the question names no device, so its frames would be ` +
            `filed under Desktop: add "device": "${sized}" (or "device": "desktop" for a desktop surface of that size)`,
        );
    }
    /* A foldable's page is one question per fold: each question's frames are taken while the phone is folded that way, on the
       phone's own screen for it, so only a phone photographed on its device has a fold. */
    if (question.fold !== undefined) {
      if (!FOLDS.includes(question.fold)) say(`${where}: "fold" is "folded" (the outer screen) or "unfolded" (the inner one), the way the phone is folded for every frame of the question`);
      else if (!native) say(`${where}: "fold" is read only where the app is photographed on a foldable phone, and this app's frames are taken in a browser: take "fold" out`);
      else if (question.device === "tablet") say(`${where}: "fold" is a foldable phone's, and this question is a tablet question: take "fold" out, or "device" (a phone question)`);
    }
    if (!Number.isInteger(question.options) || question.options < 1)
      say(`${where}: "options" is how many options this panel gets, from the reviewer's words when they named a number; 1 is the panel refined to the one they picked`);
    if (question.notes !== undefined && typeof question.notes !== "boolean")
      say(`${where}: "notes" is true only when the reviewer asks for a note of pros and cons beside each option`);
    if (question.inside !== undefined && (typeof question.inside !== "string" || !question.inside.trim()))
      say(`${where}: "inside" names the page the options sit in when it is not today's app; each option draws it from the product's parts`);
    /* The design is planned in the same stop as the map: what the reviewer asked for this panel, what they pointed at, and one
       sentence per option on how it answers those words, so the sections shown in chat before the build hold the designs about
       to be drawn, not only the questions. */
    if (typeof question.asked !== "string" || !question.asked.trim())
      say(`${where}: "asked" holds what the reviewer asked for this panel, in plain words, leaving nothing out (their exact words stay in the chat, out of the project's files): what every option has to answer`);
    const references = question.references ?? [];
    if (!Array.isArray(references) || !references.every((one) => typeof one === "string" && one.trim()))
      say(`${where}: "references" lists what the reviewer pointed at for this panel (a file path or a link), or is left out`);
    else
      for (const one of references)
        if (!/^https?:\/\//.test(one) && !existsSync(path.resolve(root, one.replace(/^~(?=\/)/, process.env.HOME ?? "~"))))
          say(`${where}: reference ${one} does not exist: a reference is a file the agent opens before drawing, or a link`);
    if (!Array.isArray(question.plan) || question.plan.length !== question.options)
      say(`${where}: "plan" has one entry per option (${question.options}): { "answers": "<one sentence: how this option answers the reviewer's words>"${references.length ? ', "from": "<the reference it draws from>"' : ""} }`);
    else
      for (const [n, one] of question.plan.entries()) {
        if (typeof one?.answers !== "string" || !one.answers.trim()) say(`${where}, plan ${n + 1}: "answers" is one sentence saying how this option answers the reviewer's words`);
        if (Array.isArray(references) && references.length && !references.includes(one?.from)) say(`${where}, plan ${n + 1}: "from" names the reference this option draws from, one of "references"`);
        /* The option file this plan is built as, named before it exists, so a look across several pages is known while it is planned. */
        if (one?.option !== undefined && !(typeof one.option === "string" && OPTION_NAME.test(one.option)))
          say(`${where}, plan ${n + 1}: "option" is the name of the option file this plan is built as, without its extension ("1-ledger"), the same name in every page's plan that shares the look`);
        else if (one?.option !== undefined && question.plan.findIndex((other) => other?.option === one.option) !== n)
          say(`${where}, plan ${n + 1}: "option" "${one.option}" names the option file of another plan of this question: each plan is its own file`);
      }
    /* Other ways to do one option: the section answers the reviewer's ask for more of one option (a comment on it, or a like with
       --asked-for-more), so its options may keep that option's frame (the look-alike check then refuses only identical pictures).
       Its shape here; whether the reviewer asked for it, in `variationsProblems`. */
    if (question.variationsOf !== undefined && !(typeof question.variationsOf === "string" && /^[a-z0-9][a-z0-9-]*\/[a-z0-9][a-z0-9-]*$/.test(question.variationsOf)))
      say(`${where}: "variationsOf" names the one option the reviewer asked other ways of, as "<question>/<option>" ("nothing-found/2-keeps-looking"), and only then`);
    if (question.literal !== undefined && typeof question.literal !== "boolean")
      say(`${where}: "literal" is true only when the reviewer asks for a reference copied as it is; otherwise only layout, structure and feel are taken from references`);
    if (question.allStates !== undefined && typeof question.allStates !== "boolean")
      say(`${where}: "allStates" is true only when every state of every option is drawn this round: the reviewer asked for them all, or named a case a later state shows`);
    /* The original of a screen that exists always comes with its exploration; only an original in another app is asked for. */
    if (question.compare !== undefined && typeof question.compare !== "boolean")
      say(`${where}: "compare" is true or false: an exploration of an existing screen always shows its original, so leave it out`);
    else if (question.compare === true && !question.today)
      say(`${where}: "compare" is true only on a question with a "today": a new screen has no original to show`);
    else if (question.compare === false && question.today && !question.today.app)
      say(`${where}: "compare" is false, but the original always comes with an exploration of an existing screen: take "compare" out`);
    if (question.screenful !== undefined && typeof question.screenful !== "boolean")
      say(`${where}: "screenful" is true only when the reviewer asked to see the first screen alone; every frame of an exploration shows the whole page otherwise`);
    if (question.standalone !== undefined && (typeof question.standalone !== "boolean" || (question.standalone && !question.today)))
      say(`${where}: "standalone" is true only when the reviewer asks for the options on a page of their own, on a question with a "today"`);
    for (const line of contextProblems(question, where)) say(line);
    if (question.today !== null) {
      if (!question.today || typeof question.today !== "object" || typeof question.today.route !== "string" || !question.today.route.startsWith("/"))
        say(`${where}: "today" must be { "route": "/…", "steps"?: [...], "network"?: [...] } (today's same surface, where the options are drawn), or null when today's product has nothing like it`);
      else {
        try {
          parseSteps(question.today.steps, `${where}: today`);
        } catch (error) {
          say(error.message);
        }
        try {
          parseNetwork(question.today.network, `${where}: today`);
        } catch (error) {
          say(error.message);
        }
        if (question.today.within !== undefined && !(Array.isArray(question.today.within) && question.today.within.length > 0 && question.today.within.every((one) => typeof one === "string" && one.trim())))
          say(`${where}: today "within" lists words today's surface prints (["Visitors", "Bounce rate"]), so only that part of the page is compared with the options`);
        for (const flag of ["animated", "loading", "fullPage", "relaunchAfter"])
          if (question.today[flag] !== undefined && typeof question.today[flag] !== "boolean") say(`${where}: today "${flag}" is true or false, as on a state`);
        /* Today's surface may live in another app named in settings.json `apps` (the original product a redesign replaces): its
           frame is photographed there, and the options, which cannot be drawn inside another app's screen, sit on a page of their own. */
        if (question.today.app !== undefined) {
          const app = question.today.app;
          if (typeof app !== "string" || !APP_NAME.test(app))
            say(`${where}: today "app" names an app of design-canvas/settings.json "apps" (lowercase letters, digits and dashes), the original product today's surface is photographed on`);
          else {
            /* A phone project's other app is another phone app on the same phone (`apps.<name>` with a "simulator" block). */
            const read = apps === undefined || native ? readSettingsSafe(path.join(root, "design-canvas")) : { settings: { apps }, error: null };
            const named = native ? Object.fromEntries(Object.entries(read.settings?.phoneApps ?? {}).filter(([, one]) => one.simulator)) : (read.settings?.apps ?? {});
            const how = native ? `{ "simulator": { "bundleId": "<its app id>", "driver": "rn-probe" }, "worktree": "../<its folder>" }` : `"http://localhost:<its port>"`;
            if (read.error) say(`${where}: today "app" is checked against design-canvas/settings.json, which cannot be read: ${read.error}`);
            else if (!named[app])
              say(
                `${where}: today "app" is "${app}", which design-canvas/settings.json does not name: add "apps": { "${app}": ${how} }` +
                  `${Object.keys(named).length ? ` (it names: ${Object.keys(named).join(", ")})` : ""}`,
              );
          }
          if (question.standalone !== true) say(`${where}: today "app" puts today's surface in another app, so its options sit on a page of their own: "standalone": true`);
          if (question.slot !== undefined) say(`${where}: "slot" is an element of this project's screen, and today's surface is in the app "${app}": take the slot out`);
        }
        /* An option of a screen that exists is built inside it: drawn at the screen's `slot`, the real screen and its data around it. */
        const inScreen = mustBeInScreen(question);
        if (question.today.app !== undefined) {
          /* Said above: another app's screen holds no slot of this project. */
        } else if (inScreen && !canSlot)
          /* A platform whose adapter cannot slot yet: its options need a page of their own. */
          say(
            `${where}: an option is built inside ${SCREEN_OF[platform.platform] ?? "a screen of this app"} only by hand for now: ask the reviewer whether its options may ` +
              `have a screen of their own ("standalone": true)`,
          );
        else if (question.slot !== undefined) {
          const bad = sourceProblem(root, question.slot);
          if (bad) say(`${where}: "slot" ${bad}: the slot names the element of today's screen the options redesign, where they are drawn, by its function (<file>#<name>) or an anchor line (<file>@<text>), which survive edits`);
        } else if (inScreen)
          say(
            `${where}: today's product has this screen, so its options are built inside it: name the part they redesign as "slot": "<file>#<function>" or "<file>@<anchor text>" ` +
              `(the element they replace), where each option is drawn with the screen's real data around it. A page of its own only when the ` +
              `reviewer asks for one: "standalone": true`,
          );
      }
    }
    /* A DOM slot (an app with no component at the element, a plain HTML app) names the element on the running page by a selector
       beside `slot`, which stays the source line. Whether it matches exactly one element there is read from the capture's DOM
       (`atProblems`). */
    const slotted = slottedIn(question, { slot: canSlot });
    if (slotted) for (const line of positionalStepProblems(question, where, { native })) say(line);
    if (question.at !== undefined) {
      if (typeof question.at !== "string" || !/^css=\S/.test(question.at))
        say(`${where}: "at" is "css=<selector>", the element of the running page the options take the place of`);
      else if (!slotted) say(`${where}: "at" goes beside "slot", on a question whose options are drawn inside the real screen: take it out, or name the slot`);
      else if (slotKind !== "dom")
        say(`${where}: "at" is read only where the slot is on the running page: this app's options are drawn through the slot lines in its own file (CanvasSlot), so take "at" out`);
    } else if (slotted && slotKind === "dom")
      say(`${where}: "at" is required: this app has no component at the slot's element, so the options take the place of the element "at" names on the running page ("at": "css=<selector>")`);
    if (!Array.isArray(question.reuse)) say(`${where}: "reuse" must list what exists and stays as it is ({ "what", "file" }), or be []`);
    else
      for (const one of question.reuse) {
        if (!one?.what || !one?.file) say(`${where}: every "reuse" entry names "what" and "file"`);
        else if (!existsSync(path.join(root, one.file))) say(`${where}: reuse "${one.what}" names ${one.file}, which does not exist`);
      }
    if (!Array.isArray(question.states) || question.states.length === 0) {
      say(`${where}: no states: every state an option has to show (loading, empty, failed, plan, credits, permission) is listed`);
      continue;
    }
    const stateIds = new Set();
    for (const state of question.states) {
      const at2 = `${where}, state ${state?.id ?? "?"}`;
      if (!ID.test(state?.id ?? "")) say(`${at2}: "id" must be lowercase letters, digits and dashes`);
      else if (stateIds.has(state.id)) say(`${at2}: the id is used twice`);
      stateIds.add(state?.id);
      for (const line of missing(state?.label, `${at2}: "label"`)) say(line);
      if (state?.animated !== undefined && typeof state.animated !== "boolean")
        say(`${at2}: "animated" is true or false: true for a state that never settles by design (a turntable, a video)`);
      if (state?.loading !== undefined && typeof state.loading !== "boolean")
        say(`${at2}: "loading" is true or false: true for a state that IS a loading state, photographed with its placeholders`);
      if (state?.group !== undefined)
        if (typeof state.group !== "string" || !state.group.trim()) say(`${at2}: "group" names the panel this state is drawn in, under the question's heading, in title case`);
      if (state?.fullPage !== undefined && typeof state.fullPage !== "boolean")
        say(`${at2}: "fullPage" is true or false: true photographs the whole page, its inner scroller too, where the page itself is the design (an open dialog or sheet stays one screen)`);
      if (state?.nothing !== undefined && (typeof state.nothing !== "boolean" || !question.slot))
        say(`${at2}: "nothing" is true only on a question with a "slot", for a state in which the option draws nothing there (the element it stands for is gone and the real screen shows)`);
      if (state?.relaunchAfter !== undefined && typeof state.relaunchAfter !== "boolean")
        say(`${at2}: "relaunchAfter" is true only for a state that leaves something open over every later screen (a modal, an app-wide confirm): the simulator starts the app again after it`);
      if (state?.new === true) {
        if (state.source) say(`${at2}: a state is either new or produced by today's code, not both`);
      } else if (!state?.source) say(`${at2}: no "source": name the code that produces this state ("<file>#<function>", or "<file>@<anchor text>"), or mark it "new": true`);
      else {
        const problem = sourceProblem(root, state.source);
        if (problem) say(`${at2}: ${problem}`);
      }
    }
    /* Every case the reviewer named has a state: in the request and in the discussion before it, each case they named is listed in
       plain words and points at the states that show it, so a case the states left out is refused here, before anything is built,
       and the plan in chat lists the cases beside their states. An empty list says the reviewer named none. */
    /* A case is shown by an option's state, or by one of today's real screens placed around the options (`context`). */
    const contextIds = new Set(Array.isArray(question.context) ? question.context.map((one) => one?.id) : []);
    const shownBy = new Set([...stateIds, ...contextIds]);
    /* A case is shown only by a frame this round draws: with several options a round draws each option's first state alone. */
    const drawsAll = question.options === 1 || question.allStates === true;
    const drawnNow = new Set([...contextIds, ...question.states.slice(0, drawsAll ? undefined : 1).map((state) => state?.id)]);
    if (!Array.isArray(question.cases))
      say(`${where}: "cases" lists every case the reviewer named for this section (in the request and the discussion before it), each { "case": "<plain words>", "states": ["<state or context id>", ...] }, or is [] when they named none`);
    else
      for (const [n, one] of question.cases.entries()) {
        const at3 = `${where}, case ${n + 1}`;
        if (typeof one?.case !== "string" || !one.case.trim()) say(`${at3}: "case" names what the reviewer named, in plain words`);
        if (!Array.isArray(one?.states) || one.states.length === 0)
          say(`${at3}: "${one?.case ?? "?"}" has no state: add the state that shows it, or say in chat why it cannot be drawn`);
        else
          for (const id of one.states)
            if (!shownBy.has(id)) say(`${at3}: "${one.case}" points at "${id}", which is neither a state nor a real screen around the options (context)`);
            else if (!drawnNow.has(id))
              say(
                `${at3}: "${one.case}" points at "${id}", which this round does not draw: with ${question.options} options a round draws ` +
                  `each option in its first state only. Set "allStates": true so every state of every option is drawn this round`,
              );
      }
    /* One panel, a few states: a panel draws at most PANEL_STATES states of an option, so a refined option's states never make one
       long section. Every state is drawn once the panel has one option, or when the reviewer asks for all of them. */
    const panels = new Map();
    for (const state of drawsAll ? question.states : question.states.slice(0, 1)) panels.set(state?.group ?? "", (panels.get(state?.group ?? "") ?? 0) + 1);
    for (const [group, count] of panels)
      if (count > PANEL_STATES)
        say(
          `${where}: ${count} states drawn in one panel${group ? ` ("${group}")` : ""}, more than the ${PANEL_STATES} a panel holds: give the states a ` +
            `"group" each, one panel per group under the question's heading, or split the question`,
        );
  }
  return problems;
}

/* Selector parts that pick an element by where it sits among others, not by what it is. */
const PLACE_PSEUDO = /:(nth-child|nth-last-child|nth-of-type|nth-last-of-type|nth-match|first-child|last-child|first-of-type|last-of-type|only-child|only-of-type)\b/i;

/**
 * Why a step picks its control by its position (`nth`, a selector by place, a sibling combinator, a phone's `after=`/`before=`),
 * or null when it names the control. Used on the steps an option's frames press: a direction may rearrange the page, so a
 * positional step lands on another control, or on none, in that direction.
 */
export function positionalStep(step, { native = false } = {}) {
  if (!step || typeof step !== "object" || "waitText" in step || "closeWelcome" in step) return null;
  if (step.nth !== undefined) return `"nth": ${JSON.stringify(step.nth)} picks one control of several by its place`;
  const targets = [step.click, step.hover, step.scroll, step.fill, step.waitFor, step.on, step.within].filter((one) => typeof one === "string");
  for (const target of targets) {
    if (/^(after|before)=/.test(target)) return `"${target}" picks the control by what sits next to it`;
    /* On the web `within` is a selector of its own; on a phone it is a name. */
    const css = target.startsWith("css=") ? target.slice(4) : target === step.within && !native ? target : null;
    if (css === null) continue;
    /* Quoted text and attribute brackets may hold any character; only the selector's own syntax is read. */
    const bare = css.replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g, '""').replace(/\[[^\]]*\]/g, "[]");
    const pseudo = PLACE_PSEUDO.exec(bare);
    if (pseudo) return `"${target}" picks by place (:${pseudo[1]})`;
    const sibling = /[+~]/.exec(bare.replace(/\([^)]*\)/g, "()"));
    if (sibling) return `"${target}" picks by place (the sibling combinator "${sibling[0]}")`;
  }
  return null;
}

/**
 * The steps an option's frames press (today's, replayed on every option of a question drawn inside the real screen), refused
 * when one picks its control by position: one line each, with the reason.
 */
export function positionalStepProblems(question, where, { native = false } = {}) {
  const steps = Array.isArray(question?.today?.steps) ? question.today.steps : [];
  const problems = [];
  steps.forEach((step, at) => {
    const why = positionalStep(step, { native });
    if (why)
      problems.push(
        `${where}: today step ${at + 1} (${describeStep(step)}) presses by position: ${why}, and every option's frame presses it on a page a direction may rearrange, where it misses. ` +
          `Press by name: the control's words ({ "click": "<its words>" }) or a test id every direction keeps ("css=[data-testid=<id>]", "tag=<id>" on a phone)`,
      );
  });
  return problems;
}

/**
 * What the capture needs from a question's `today`: the address, the presses, the data rules (`network`, as on a screen, merged
 * with the canvas's per operation), the crop, and how it is photographed (`animated` for a surface that never settles,
 * `fullPage`, `relaunchAfter`), the same fields a state carries. With no words to expect, a web page proves itself by its body; an
 * app on a device has no body in its tree, so its frame carries no selector there (`native`).
 */
export function todayFrame(today, { native = false } = {}) {
  return {
    route: today.route,
    /* Another app's surface (`app` in settings.json `apps`): the capture photographs it there, and Open opens it there. */
    ...(today.app ? { app: today.app } : {}),
    ...(today.steps?.length ? { steps: today.steps } : {}),
    ...(today.network?.length ? { network: today.network } : {}),
    ...(today.expect?.length ? { expect: today.expect } : native ? {} : { expectSelector: "body" }),
    ...(today.within?.length ? { scopeWords: today.within } : {}),
    ...(today.animated ? { animated: true } : {}),
    ...(today.loading ? { loading: true } : {}),
    ...(today.fullPage ? { fullPage: true } : {}),
    ...(today.relaunchAfter ? { relaunchAfter: true } : {}),
  };
}

/**
 * The real screens around a question's options (`context`): steps of the flow that are not being redesigned but complete the
 * picture (the page a connection flow lands on, the screen it starts from). Each is the running app at its route, shown in the
 * panel as a row with no number and no verdicts, at the start (`after: "start"`) or after the options (the default).
 */
function contextProblems(question, where) {
  if (question.context === undefined) return [];
  if (!Array.isArray(question.context))
    return [`${where}: "context" lists the real screens shown around the options: [{ "id", "label", "route", "expect", "steps"?, "after"?: "start" | "options", "repeats"?: "<a frame of this canvas it shows again>", "animated"?: true }]`];
  const problems = [];
  const ids = new Set();
  for (const [at, one] of question.context.entries()) {
    const here = `${where}, context ${one?.id ?? at + 1}`;
    if (!CONTEXT_ID.test(one?.id ?? "")) problems.push(`${here}: "id" starts with a letter, then lowercase letters, digits and dashes`);
    /* `<question>-today` is the frame of today's design on a question that compares. */
    else if (one.id === "today") problems.push(`${here}: "today" is taken by today's design frame (${question.id}-today): name the screen another way`);
    else if (ids.has(one.id)) problems.push(`${here}: the id is used twice`);
    ids.add(one?.id);
    problems.push(...missing(one?.label, `${here}: "label"`));
    if (typeof one?.route !== "string" || !one.route.startsWith("/")) problems.push(`${here}: "route" is the app's address of this screen, starting with /`);
    /* The frame's proof that it photographed this screen: a redirect (a login page) or a wrong page prints none of these words. */
    if (!(Array.isArray(one?.expect) && one.expect.length > 0 && one.expect.every((words) => typeof words === "string" && words.trim())))
      problems.push(`${here}: "expect" lists one or more phrases this screen prints (["Camera Ready"]), the frame's proof that it is this screen`);
    try {
      parseSteps(one?.steps, here);
    } catch (error) {
      problems.push(error.message);
    }
    if (one?.after !== undefined && !["start", "options"].includes(one.after))
      problems.push(`${here}: "after" is "start" (shown before the options) or "options" (after them, the default)`);
    if (one?.repeats !== undefined && (typeof one.repeats !== "string" || !one.repeats.trim()))
      problems.push(`${here}: "repeats" names the frame of this canvas that the context screen shows again`);
    if (one?.animated !== undefined && typeof one.animated !== "boolean")
      problems.push(`${here}: "animated" is true for a screen that never settles by design or by content (a live camera, a clock), as on a state`);
  }
  return problems;
}

/** Where the round keeps which `variationsOf` the reviewer's own ask accepted, per question: written by tools only. */
const variationsFile = (canvasDir, slug) => path.join(canvasDir, "rounds", `variations-${slug}.json`);
const readVariations = (canvasDir, slug) => {
  try {
    return JSON.parse(readFileSync(variationsFile(canvasDir, slug), "utf8"));
  } catch {
    return {};
  }
};
/**
 * Options built here and photographed on a canvas of another project (SKILL.md, "Options built in another app") get their likes
 * and dislikes there. The map names that canvas once, `"verdictsFrom": { "project": "<its root>", "canvas": "<its slug>" }`
 * (the root absolute or from this project's), and `--verdicts-from <root> --verdicts-canvas <slug>` names it for one run.
 */
let verdictsOverride = null;
const hostLink = (canvasDir, map) => {
  const link = verdictsOverride ?? map?.verdictsFrom;
  return link ? { root: path.resolve(path.dirname(canvasDir), String(link.project ?? "")), canvas: link.canvas } : null;
};

/** The option page an address shows, `{ slug, question, option }` from `/design-canvas/explore/<slug>/<question>/<option>` under any base path, or null. */
export function optionOfRoute(route) {
  const found = /(?:^|\/)design-canvas\/explore\/([a-z0-9][a-z0-9-]*)\/([a-z0-9][a-z0-9-]*)\/([^/?#]+?)\/?(?:[?#]|$)/.exec(String(route ?? ""));
  return found ? { slug: found[1], question: found[2], option: found[3] } : null;
}

/* The other canvas's verdicts a round here has acted on, kept spent in this project too, each by its id and the time it was last
   given (a verdict given again is a new one); the round also marks them done in that canvas's signed file. */
const hostSpentFile = (canvasDir, slug) => path.join(canvasDir, "rounds", `host-verdicts-${slug}.json`);
const readHostSpent = (canvasDir, slug) => {
  try {
    const spent = JSON.parse(readFileSync(hostSpentFile(canvasDir, slug), "utf8")).spent;
    return Array.isArray(spent) ? spent : [];
  } catch {
    return [];
  }
};
/**
 * The likes and dislikes of the linked canvas (`verdictsFrom`) on this map's options, as records of this canvas: each on its
 * option's first frame (`<question>-<option>`), its id `<that canvas>:<id>`, `consumedAt` once a round here or there acted on it,
 * and `hostKey` the key that marks it spent. A frame belongs to the option whose page it photographed (the capture's record of
 * the frame, else the address on the record); a frame of another map or of a question this map does not have is left out.
 * Read through the canvas's own reader, so a file changed outside the canvas is refused. `{ verdicts }` or `{ error }`.
 */
export async function hostVerdicts({ canvasDir, slug, map }) {
  const link = hostLink(canvasDir, map);
  if (!link) return { verdicts: [] };
  const hostDir = path.join(link.root, "design-canvas");
  if (!ID.test(link.canvas ?? "") || !existsSync(hostDir))
    return { error: `"verdictsFrom" names ${link.root} and canvas ${JSON.stringify(link.canvas)}: it is the root of the project whose canvas photographs these options (it holds design-canvas/) and that canvas's slug` };
  const { commentPaths, integrityProblem, readCommentFile } = await import(pathToFileURL(coreFile("comment-file.mjs")).href);
  const review = await readCommentFile(commentPaths(hostDir, link.canvas));
  const changed = integrityProblem(review, link.canvas);
  if (changed) return { error: `the ${link.canvas} canvas in ${link.root}: ${changed}` };
  /* Another project's verdicts decide a round here only from a file the canvas signed: an older unsigned one is not taken. */
  if (review.integrity !== "ok")
    return { error: `the ${link.canvas} canvas in ${link.root} has no signed review file, so its likes cannot decide a round here: record them there again with the canvas or ${toolCommand("verdicts.mjs")}` };
  let shots = [];
  try {
    shots = JSON.parse(readFileSync(path.join(hostDir, "shots", link.canvas, "manifest.json"), "utf8")).shots ?? [];
  } catch {
    /* Never captured: each record's own address decides. */
  }
  const photographed = new Map(shots.map((shot) => [shot.screenId, shot.url]));
  const questions = new Set((map?.questions ?? []).map((one) => one.id));
  const spent = new Set(readHostSpent(canvasDir, slug));
  const verdicts = [];
  for (const one of review.comments ?? []) {
    if (one.kind !== "like" && one.kind !== "dislike") continue;
    /* The signed record's own address decides; the capture's record is read only for a verdict recorded without one. */
    const page = optionOfRoute(one.route ? one.route : photographed.get(one.screenId));
    if (!page || page.slug !== slug || !questions.has(page.question)) continue;
    const hostKey = `${link.canvas}:${one.id}@${one.editedAt ?? one.createdAt ?? ""}`;
    verdicts.push({
      id: `${link.canvas}:${one.id}`,
      screenId: `${page.question}-${page.option}`,
      kind: one.kind,
      hostKey,
      ...(one.consumedAt || spent.has(hostKey) ? { consumedAt: one.consumedAt ?? "spent by a round here" } : {}),
      /* Spent by an earlier round here, from before those were marked in that canvas's own file: the next round marks it there. */
      ...(!one.consumedAt && spent.has(hostKey) ? { spentHere: true } : {}),
    });
  }
  return { verdicts };
}

/** Records (or, with null, forgets) the ask that made a question's options other ways to do one option. */
export function recordVariations(canvasDir, slug, questionId, accepted) {
  const all = readVariations(canvasDir, slug);
  if (accepted) all[questionId] = { option: accepted.option, by: accepted.by, at: new Date().toISOString() };
  else if (questionId in all) delete all[questionId];
  else return;
  mkdirSync(path.dirname(variationsFile(canvasDir, slug)), { recursive: true });
  writeFileSync(variationsFile(canvasDir, slug), `${JSON.stringify(all, null, 2)}\n`);
}

/**
 * `variationsOf` records a reviewer's ask; it is never a way around the "different patterns" rule. It holds only when the option it
 * names was photographed in an earlier round of this exploration (never in a first round), and the reviewer asked for other ways
 * to do it: a like with --asked-for-more (recorded by --next-round), or a note of theirs on that option, still open. Returns
 * `{ problems, accepted }`, `accepted` the asks this check found in a note, for the round to record (`recordVariations`).
 */
export async function variationsProblems({ canvasDir, slug, map }) {
  const asking = (map.questions ?? []).filter((one) => typeof one?.variationsOf === "string");
  if (asking.length === 0) return { problems: [], accepted: [] };
  let earlier = [];
  try {
    const generated = JSON.parse(readFileSync(path.join(canvasDir, "generated", `explore-${slug}.json`), "utf8"));
    earlier = (generated.explorations ?? []).flatMap((group) => (group.screens ?? []).map((screen) => screen.id));
  } catch {
    /* No earlier round. */
  }
  let comments = [];
  try {
    const file = JSON.parse(readFileSync(path.join(canvasDir, "comments", `${slug}.json`), "utf8"));
    comments = Array.isArray(file) ? file : (file.comments ?? []);
  } catch {
    /* No review file. */
  }
  const recorded = readVariations(canvasDir, slug);
  let host;
  const onHost = async () => (host ??= (await hostVerdicts({ canvasDir, slug, map })).verdicts ?? []);
  const problems = [];
  const accepted = [];
  for (const question of asking) {
    const [owner, option] = question.variationsOf.split("/");
    const head = `${owner}-${option}`;
    const ofOption = (id) => id === head || String(id).startsWith(`${head}-`);
    const where = `question ${question.id}: "variationsOf": "${question.variationsOf}"`;
    if (!earlier.some(ofOption)) {
      problems.push(`${where} names an option no earlier round of this exploration photographed: other ways to do one option come only after the reviewer has seen it, so take "variationsOf" out`);
      continue;
    }
    /* A record holds only when the review file's own signed history shows its note or like on that option: a record written by
       hand names nothing the reviewer wrote. */
    const record = recorded[question.id];
    if (record?.option === question.variationsOf && (await askedOnRecord(canvasDir, slug, record.by, ofOption))) continue;
    /* Or a like on the linked canvas of another project (`verdictsFrom`), which that canvas's signed file still holds. */
    if (record?.option === question.variationsOf && (await onHost()).some((one) => one.id === record.by && one.kind === "like" && ofOption(one.screenId))) continue;
    /* An open note the agent has not worked yet: the ask this round answers (a drained one was answered already). */
    const note = comments.find((one) => (one.kind === undefined || one.kind === "note") && !one.consumedAt && ofOption(one.screenId));
    if (note) accepted.push({ question: question.id, option: question.variationsOf, by: note.id });
    else
      problems.push(
        `${where}: no open note of the reviewer's on that option, not yet worked, asks for it, and no like with --asked-for-more chose it. Take "variationsOf" out: ` +
          `the section's options are then different patterns, as every first-round direction is`,
      );
  }
  return { problems, accepted };
}

/**
 * Whether the review file's history (`comments/.history`, a commit per write the canvas or a skill command made) holds, in a
 * version signed on this machine, the comment `by` as a note or a like on a frame of the option (`ofOption`). With no history
 * (a machine without git), the review file as it is now decides.
 */
async function askedOnRecord(canvasDir, slug, by, ofOption) {
  const { signedByCanvas } = await import(pathToFileURL(coreFile("comment-file.mjs")).href);
  const asks = (text) => {
    try {
      const file = JSON.parse(text);
      return (Array.isArray(file) ? file : (file.comments ?? [])).some((one) => one.id === by && (one.kind === undefined || one.kind === "note" || one.kind === "like") && ofOption(one.screenId));
    } catch {
      return false;
    }
  };
  const history = path.join(canvasDir, "comments", ".history");
  const name = `${slug}.json`;
  let commits;
  try {
    commits = execFileSync("git", ["-C", history, "log", "--format=%H", "-n", "500", "--", name], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).split("\n").filter(Boolean);
  } catch {
    commits = null;
  }
  if (!commits || commits.length === 0) {
    try {
      return asks(readFileSync(path.join(canvasDir, "comments", name), "utf8"));
    } catch {
      return false;
    }
  }
  for (const commit of commits) {
    let text;
    try {
      text = execFileSync("git", ["-C", history, "show", `${commit}:${name}`], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    } catch {
      continue;
    }
    if (asks(text) && (await signedByCanvas(text))) return true;
  }
  return false;
}

/**
 * What the canvas already holds, checked before any build (the declaration lint would refuse it only after a whole round): a
 * question id that is also a frame or flow id of the canvas the exploration joins (ids are resolved across flows, explorations
 * and screens), and a context screen that is a frame of that canvas (the same address, steps and data) without `repeats`
 * naming it. The exploration's own frames from an earlier round are not the canvas's. Empty when no canvas of this name exists.
 */
export async function canvasProblems({ canvasDir, slug, map }) {
  let dumped;
  try {
    const { screensFor } = await import("./dump-screens.mjs");
    dumped = await screensFor(canvasDir, slug);
  } catch {
    return [];
  }
  let earlier = new Set();
  try {
    const generated = JSON.parse(readFileSync(path.join(canvasDir, "generated", `explore-${slug}.json`), "utf8"));
    earlier = new Set([...(generated.flows ?? []), ...(generated.explorations ?? [])].map((group) => group.id));
  } catch {
    /* No earlier round. */
  }
  const { describeSteps } = await import("./steps.mjs");
  const screens = (dumped.screens ?? []).filter((screen) => !earlier.has(screen.flowId));
  const groups = [...(dumped.groups ?? []).map((group) => group.id), ...(dumped.kinds ?? []).map((kind) => kind.id)].filter((id) => !earlier.has(id));
  const screenIds = new Set(screens.map((screen) => screen.id));
  const keyOf = (one) => `${one.device ?? "desktop"} ${one.url} ${describeSteps(one.steps)} ${networkKey(one.network)}`;
  const byKey = new Map(screens.filter((screen) => screen.url).map((screen) => [keyOf(screen), screen.id]));
  const problems = [];
  const groupId = (text) => text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  for (const question of map.questions ?? []) {
    const panels = [question.id, ...[...new Set((question.states ?? []).map((state) => state.group ?? ""))].slice(1).map((group) => `${question.id}-${groupId(group)}`)];
    for (const id of panels)
      if (screenIds.has(id) || groups.includes(id))
        problems.push(`question ${question.id}: its section id "${id}" is also a ${screenIds.has(id) ? "frame" : "flow"} id of the ${slug} canvas, and ids are resolved across flows, explorations and frames: give the question another id`);
    for (const one of Array.isArray(question.context) ? question.context : []) {
      if (typeof one?.route !== "string") continue;
      const same = byKey.get(keyOf({ device: question.device, url: one.route, steps: one.steps, network: [] }));
      if (one.repeats !== undefined && !screenIds.has(one.repeats))
        problems.push(`question ${question.id}, context ${one.id}: repeats "${one.repeats}", which is not a frame of the ${slug} canvas`);
      else if (same && one.repeats !== same)
        problems.push(`question ${question.id}, context ${one.id}: it is the frame "${same}" of the ${slug} canvas (the same address and steps): write "repeats": "${same}" on it, so it is shown again on purpose`);
    }
  }
  return problems;
}

/* A part of an address that is data (an id, a number, a token): the explorer's rule (`pageIdOf`), so `/tasks/<id>` is one page. */
const DATA_PART = /^[0-9a-f-]{12,}$|^\d{4,}$|^[A-Za-z0-9_-]{20,}$/i;
const pageParts = (route) => String(route ?? "").split(/[?#]/)[0].split("/").filter(Boolean);
const samePage = (a, b) => a.length === b.length && a.every((part, at) => part === b[at] || (DATA_PART.test(part) && DATA_PART.test(b[at])));

/** Each canvas of a loaded declaration with its own screens, each as the surface it shows (`surfaceOf`): an exploration's frames
    and befores (`reference` flows) are not its screens, nor is a frame taken from another app. */
const canvasPages = async (loaded) => {
  const { declarationFor, slugsOf } = await import("./declarations.mjs");
  return slugsOf(loaded).map((other) => {
    const flows = declarationFor(loaded, other).declaration?.flows ?? [];
    const surfaces = flows.filter((flow) => !flow.reference && !flow.app).flatMap((flow) => (flow.screens ?? []).filter((screen) => screen.route && !screen.app).map(surfaceOf));
    return { other, surfaces };
  });
};

/* A surface is a page and what is done on it: its path, its query, its steps and its pinned state. Two are the same only when all
   four agree; a part reached by presses on a page another canvas shows at rest is a different surface. */
const queryOf = (route) => {
  const at = String(route ?? "").split("#")[0].indexOf("?");
  if (at === -1) return "";
  return [...new URLSearchParams(String(route).split("#")[0].slice(at + 1)).entries()].map(([key, value]) => `${key}=${value}`).sort().join("&");
};
const surfaceOf = (one) => ({ parts: pageParts(one?.route), query: queryOf(one?.route), steps: (one?.steps ?? []).map(describeStep).join(", "), state: String(one?.state ?? "") });
const sameSurface = (a, b) => samePage(a.parts, b.parts) && a.query === b.query && a.steps === b.steps && a.state === b.state;

/* The projects with a canvas on this machine, by root: the list the canvas server keeps (tool/serve.mjs, `portsFile`), which
   CANVAS_PORTS_FILE replaces as it does there. */
const canvasProjects = () => {
  const file = process.env.CANVAS_PORTS_FILE ? path.resolve(process.env.CANVAS_PORTS_FILE) : path.join(homedir(), ".config", "design-canvas", "canvas-ports.json");
  try {
    const list = JSON.parse(readFileSync(file, "utf8"));
    return list && typeof list === "object" && !Array.isArray(list) ? Object.keys(list) : [];
  } catch {
    return [];
  }
};
/* One app at two addresses only when the scheme, host and port agree; localhost, 127.0.0.1 and [::1] are one host. */
const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);
const sameApp = (a, b) => {
  try {
    const [one, two] = [new URL(a), new URL(b)];
    const host = (url) => (LOOPBACK.has(url.hostname) ? "loopback" : url.hostname);
    return one.protocol === two.protocol && host(one) === host(two) && one.port === two.port;
  } catch {
    return false;
  }
};
/**
 * The canvases of the app at `url`, by the project that serves it: every project on the machine's canvas list, other than this
 * one, whose settings `appUrl` is that address, each with the pages of its canvases' own screens (`canvasPages`). A project whose
 * settings or declaration cannot be read is left out.
 */
const appCanvases = async (canvasDir, url) => {
  const real = (at) => {
    try {
      return realpathSync(at);
    } catch {
      return null;
    }
  };
  const own = real(path.dirname(canvasDir));
  const found = [];
  for (const root of new Set(canvasProjects().map(real).filter((one) => one && one !== own))) {
    const dir = path.join(root, "design-canvas");
    if (!existsSync(dir)) continue;
    const appUrl = readSettingsSafe(dir).settings?.appUrl;
    if (!appUrl || !sameApp(appUrl, url)) continue;
    try {
      const { loadDeclarations } = await import("./declarations.mjs");
      const loaded = await loadDeclarations(dir);
      if (loaded.registry || loaded.bare) found.push({ root, pages: await canvasPages(loaded) });
    } catch {
      /* Not a canvas this check can read: it decides nothing. */
    }
  }
  return found;
};

/* ------------------------------------------------------------------ joining a canvas that exists: only on the reviewer's yes */

/**
 * An exploration gets a canvas of its own. It goes onto a canvas that exists (one of this project it did not make, or another
 * project's through `verdictsFrom`) only after the agent named that canvas to the reviewer (`--ask-join <canvas>`) and the reviewer
 * said yes (`--join <canvas>`, which the hook lets run only after a message the person typed after the question). The record is
 * `design-canvas/rounds/join-<canvas>.json`: `{ asked: { at, from, project? }, approved?: { at, from, project? } }`.
 */
export const joinFile = (canvasDir, canvas) => path.join(canvasDir, "rounds", `join-${canvas}.json`);
export function readJoin(canvasDir, canvas) {
  try {
    const record = JSON.parse(readFileSync(joinFile(canvasDir, canvas), "utf8"));
    return record && typeof record === "object" && !Array.isArray(record) ? record : {};
  } catch {
    return {};
  }
}
const writeJoin = (canvasDir, canvas, record) => {
  mkdirSync(path.dirname(joinFile(canvasDir, canvas)), { recursive: true });
  writeFileSync(joinFile(canvasDir, canvas), `${JSON.stringify(record, null, 2)}\n`);
};
/** Whether the reviewer approved putting work on `canvas` (of `project`, another project's root, when given) after being asked. */
export function joinApproved(canvasDir, canvas, project = null) {
  const { asked, approved } = readJoin(canvasDir, canvas);
  if (!asked || !approved || String(approved.at) < String(asked.at)) return false;
  return project ? path.resolve(String(approved.project ?? "")) === path.resolve(project) : !approved.project;
}
/** The question shown to the reviewer, naming the canvas. */
export const joinQuestion = (canvas, project = null) =>
  `This exploration would go on the existing ${canvas} canvas${project ? ` of ${project}` : ""}, beside its screens, and that canvas's ` +
  `declaration and pictures would change. Put it there, or keep it on a canvas of its own?`;
/** `--ask-join <canvas>`: the question asked, now; any approval given before it no longer counts. */
export function recordJoinAsked({ canvasDir, canvas, from, project = null, now = new Date() }) {
  writeJoin(canvasDir, canvas, { asked: { at: now.toISOString(), from, ...(project ? { project } : {}) } });
  return joinFile(canvasDir, canvas);
}
/** `--join <canvas>`: `{ ok: true }` once the approval is recorded, or `{ problem }` when the question was never asked. */
export function recordJoinApproved({ canvasDir, canvas, from, project = null, now = new Date() }) {
  const record = readJoin(canvasDir, canvas);
  if (!record.asked) return { problem: `the reviewer was never asked about the ${canvas} canvas: ask with --ask-join ${canvas}, end the turn and wait for their answer` };
  const askedFor = record.asked.project ? path.resolve(String(record.asked.project)) : null;
  if ((askedFor ?? null) !== (project ? path.resolve(project) : null))
    return { problem: `the question asked was about the ${canvas} canvas${askedFor ? ` of ${askedFor}` : " of this project"}: ask again about this one with --ask-join` };
  writeJoin(canvasDir, canvas, { ...record, approved: { at: now.toISOString(), from, ...(project ? { project } : {}) } });
  return { ok: true };
}

/* Kept word for word with explore-round.mjs: the mark of a canvas file an exploration's round wrote. */
const GENERATED_CANVAS_MARK = "An exploration canvas, written from its approved question map by snap.mjs --explore.";
/**
 * Whether `slug` names a canvas of this project that an exploration did not make: declared in the record, or a canvas file without
 * the round's mark. Null when the declaration cannot be read and no such file is there.
 */
export async function existingCanvas(canvasDir, slug) {
  const file = path.join(canvasDir, "project", "canvases", `${slug}.ts`);
  if (existsSync(file)) {
    try {
      return !readFileSync(file, "utf8").includes(GENERATED_CANVAS_MARK);
    } catch {
      return true;
    }
  }
  try {
    const { loadDeclarations, slugsOf } = await import("./declarations.mjs");
    return slugsOf(await loadDeclarations(canvasDir)).includes(slug);
  } catch {
    return null;
  }
}

/**
 * The refusals of putting this map on a canvas that exists without the reviewer's yes: a map whose slug is a canvas of this project
 * an exploration did not make, and a map that names another project's canvas in `verdictsFrom`. Empty otherwise, and empty for a
 * canvas the exploration made itself in an earlier round.
 */
export async function joinProblems({ canvasDir, slug, map }) {
  const problems = [];
  const tool = toolCommand("explore-map.mjs");
  if ((await existingCanvas(canvasDir, slug)) && !joinApproved(canvasDir, slug))
    problems.push(
      `the canvas "${slug}" already exists with screens of its own, and an exploration goes on an existing canvas only after the reviewer ` +
        `says yes to it by name: give this exploration a slug of its own, or ask with ${tool} --canvas ${slug} --ask-join ${slug}, end the turn and wait`,
    );
  const link = hostLink(canvasDir, map);
  if (link && !joinApproved(canvasDir, link.canvas, link.root))
    problems.push(
      `"verdictsFrom" puts these options on the ${link.canvas} canvas of ${link.root}, and an exploration goes on an existing canvas only ` +
        `after the reviewer says yes to it by name: take "verdictsFrom" out, or ask with ${tool} --canvas ${slug} --ask-join ${link.canvas} ` +
        `--join-project ${link.root}, end the turn and wait`,
    );
  return problems;
}

/**
 * One line per question whose today's surface (page, query, steps and state, never the page alone) is already a screen of another
 * canvas, here or on the app's project (`today.app`). It informs and changes nothing: the exploration keeps its own canvas, and the
 * agent may ask the reviewer whether to put it there instead. Empty when the map is already on that canvas.
 */
export async function joinNotes({ canvasDir, slug, map }) {
  const withToday = (map?.questions ?? []).filter((question) => typeof question?.today?.route === "string");
  if (withToday.length === 0) return [];
  const notes = [];
  const tool = toolCommand("explore-map.mjs");
  const line = (question, where, ask) =>
    `question ${question.id}: today's surface is also a screen of ${where}. This exploration stays on its own canvas "${slug}". You may ask ` +
    `the reviewer whether to put it there instead (${ask}); it goes there only after their yes`;
  const own = withToday.filter((question) => !question.today.app);
  if (own.length) {
    try {
      const { loadDeclarations } = await import("./declarations.mjs");
      const pages = (await canvasPages(await loadDeclarations(canvasDir))).filter((one) => one.other !== slug);
      for (const question of own) {
        const today = surfaceOf(question.today);
        const on = pages.filter((one) => one.surfaces.some((surface) => sameSurface(today, surface))).map((one) => one.other);
        for (const canvas of on) notes.push(line(question, `the ${canvas} canvas`, `${tool} --canvas ${slug} --ask-join ${canvas}`));
      }
    } catch {
      /* A declaration this check cannot read: the round says what is wrong with it. */
    }
  }
  const apps = readSettingsSafe(canvasDir).settings?.apps ?? {};
  const byUrl = new Map();
  const link = hostLink(canvasDir, map);
  for (const question of withToday.filter((one) => one.today.app)) {
    const url = apps[question.today.app];
    if (!url) continue;
    if (!byUrl.has(url)) byUrl.set(url, await appCanvases(canvasDir, url));
    const today = surfaceOf(question.today);
    for (const { root, pages } of byUrl.get(url))
      for (const one of pages)
        if (one.surfaces.some((surface) => sameSurface(today, surface)) && !(link && link.root === root && link.canvas === one.other))
          notes.push(line(question, `the ${one.other} canvas of ${root}`, `${tool} --canvas ${slug} --ask-join ${one.other} --join-project ${root}`));
  }
  return notes;
}

/** A question's context screens in the order they are shown: those at the start, then those after the options. */
export function contextScreens(question) {
  const all = Array.isArray(question?.context) ? question.context : [];
  return { start: all.filter((one) => one.after === "start"), end: all.filter((one) => one.after !== "start") };
}

/* A part of a page renders on the canvas's own route. A whole page renders under the address of the page it stands for, so the
   app's shell and that page's layouts wrap it exactly as they wrap the page (`optionPages` in option-lint.mjs writes the route). */
export const optionPageAt = (question, option, native = false) =>
  native ? "" : option.page === true ? (question.today?.route ?? "").split("?")[0] : typeof option.page === "string" ? option.page : "";
/* An option of a screen that exists is drawn inside it (the map's `slot`, `CanvasSlot` in the app's file): its frames open today's page,
   steps and all, with the option named in the address, so the real screen and its data are around it. A question with a page of its
   own (`standalone: true`) is never slotted, whatever its `slot` says. `how` is what the platform can do: its adapter or its
   `capabilities` (`slot`), or, as before adapters, a boolean that is true for a phone app (which then cannot slot). */
const canSlotBy = (how) => (how && typeof how === "object" ? (how.capabilities ?? how).slot !== false : !how);
export const slottedIn = (question, how = false) => canSlotBy(how) && question.standalone !== true && Boolean(question.slot) && Boolean(question.today);

/**
 * The questions of a map whose options take the place of an element of the running page (a DOM slot, the map's `at`): what the
 * canvas runtime places each option at, `[{ question, name: "<slug>/<question>", at }]`.
 */
export function domSlots(slug, map) {
  return (map?.questions ?? [])
    .filter((question) => typeof question?.at === "string" && /^css=\S/.test(question.at) && slottedIn(question, { slot: true }))
    .map((question) => ({ question: question.id, name: `${slug}/${question.id}`, at: question.at }));
}

/* A frame's page with what the canvas adds to its address taken out (the option it draws, its state, the Open link), and its
   presses without the ones that only wait for words: two frames of one page compare equal. */
const PINNED_PARAMS = /([?&])(?:explore|state|design-canvas-open)=[^&#]*/g;
const pageOf = (route) =>
  String(route ?? "")
    .replace(PINNED_PARAMS, "$1")
    .replace(/\?&+/g, "?")
    .replace(/&&+/g, "&")
    .replace(/[?&]+(?=#|$)/g, "");
const pressesOf = (steps) => JSON.stringify((Array.isArray(steps) ? steps : []).filter((step) => !(step && typeof step === "object" && "waitText" in step)));

/**
 * The map's `at` judged on the page (web.md 2.4 B): a loose selector puts the option on every page that has a matching element,
 * so it must match exactly one element on today's surface (the question's own option frames, counted before the option is
 * placed, and every frame of the same page and presses) and none on the canvas's other frames. `frames` are the canvas's screens
 * (`{ id, route, steps }`); `found` is what the capture's DOM read, `{ [frameId]: { [at]: <elements matched> } }`. A frame with
 * no count for a selector is not judged. Returns the problems, one line each.
 */
export function atProblems({ slug, map, frames, found }) {
  const problems = [];
  for (const slot of domSlots(slug, map)) {
    const question = map.questions.find((one) => one.id === slot.question);
    const today = `${pageOf(question.today.route)}\n${pressesOf(question.today.steps)}`;
    /* A frame reached by today's presses and more (a sheet opened over a tab of a one-page app, another tab) comes after today's
       surface, where the option is already placed: the element may be there or not, but at most once. What the selector must
       not match is a page the steps pass through before today's surface. */
    const todayPresses = JSON.parse(pressesOf(question.today.steps));
    const deeper = (frame) => {
      if (pageOf(frame.route) !== pageOf(question.today.route)) return false;
      const presses = JSON.parse(pressesOf(frame.steps));
      return presses.length > todayPresses.length && JSON.stringify(presses.slice(0, todayPresses.length)) === JSON.stringify(todayPresses);
    };
    for (const frame of frames ?? []) {
      const count = found?.[frame.id]?.[slot.at];
      if (!Number.isInteger(count)) continue;
      const own = String(frame.route ?? "").includes(`explore=${slot.name}/`) || `${pageOf(frame.route)}\n${pressesOf(frame.steps)}` === today;
      if (own && count !== 1)
        problems.push(`${question.id}: "at" ${slot.at} matches ${count} element(s) on ${frame.id} (today's surface): it must match exactly one, the element the options take the place of`);
      else if (!own && deeper(frame) && count > 1)
        problems.push(`${question.id}: "at" ${slot.at} matches ${count} element(s) on ${frame.id}, today's surface with more pressed: it may match one there at most`);
      else if (!own && !deeper(frame) && count > 0)
        problems.push(
          `${question.id}: "at" ${slot.at} matches ${count} element(s) on ${frame.id}, a frame of another page: a loose selector puts the option there too, so make it match only on today's surface`,
        );
    }
  }
  return problems;
}
/* A screen that exists always comes with its original: the round photographs it and every option's switch flips to it. An original
   in another app (`today.app`) is photographed only when the question asks for it (`compare: true`). */
export const showsToday = (question) => Boolean(question?.today) && (question.today.app ? question.compare === true : question.compare !== false);

/** A builder's whole prompt: one line, since a fork already carries the session and its brief is printed by --brief. */
export const builderPrompt = ({ id, slug, tool }) => `You build direction ${id}: run ${tool} --canvas ${slug} --brief ${id} and follow it.`;

/** The direction ids the go starts a builder for: the directions file's, else the options of the map's first question. */
export function builderPromptIds(directions, map) {
  if (Array.isArray(directions) && directions.length) return directions.map((one) => one.id).filter(Boolean);
  const first = map?.questions?.[0];
  const count = Number.isInteger(first?.options) ? first.options : 0;
  return Array.from({ length: count }, (_, at) => `${at + 1}`);
}

/** When a direction's builder last started: written by `--brief <id>` (rounds/<slug>/builder-<id>.start.json, `{ at }`). */
export const builderStartFile = (canvasDir, slug, id) => path.join(canvasDir, "rounds", slug, `builder-${id}.start.json`);

/** The last `--wait-builders` of a canvas (rounds/<slug>/wait-builders.json, `{ began, anchor, ended }`). */
export const builderWaitFile = (canvasDir, slug) => path.join(canvasDir, "rounds", slug, "wait-builders.json");

/** A wait that begins this soon after the last one ended continues it: several waits in a row answer as one wait over all. */
export const WAIT_CHAIN_MS = 15_000;
/** How long `--since now` waits for a builder that finished before the wait to start again before its last verdict counts. */
export const WAIT_GRACE_MS = 90_000;
/** A builder with no done record, no look and no change to its files for this long has stopped without saying done. */
export const WAIT_SILENT_MS = 600_000;

/** A builder's closing record, written by `--builder-done <id>` (rounds/<slug>/builder-<id>.done.json, `{ at, verdict, why, look }`). */
export const builderDoneFile = (canvasDir, slug, id) => path.join(canvasDir, "rounds", slug, `builder-${id}.done.json`);

/**
 * Whether a builder may close with `verdict`: a pass needs a last look that passed after the builder's last start and the go.
 * Returns the reason it is refused, or null.
 */
export function builderDoneProblem({ verdict, look = null, start = 0, goTime = 0 }) {
  if (verdict !== "pass" && verdict !== "fail") return `--verdict is pass or fail, not ${JSON.stringify(verdict)}`;
  if (verdict === "fail") return null;
  const at = Date.parse(look?.at ?? "") || 0;
  if (!look || !at) return "no look run is recorded for this direction: run explore-look until LOOK PASS, or close with --verdict fail --why";
  if (at < Math.max(goTime || 0, start || 0)) return "the last recorded look is older than this builder's start: run explore-look again";
  if (look.verdict !== "pass") return `the last look ended on LOOK ${String(look.verdict ?? "without a verdict").toUpperCase()}, not LOOK PASS: fix its lines and run explore-look again, or close with --verdict fail --why`;
  return null;
}

/**
 * One direction's state for `--wait-builders`: "pass", "fail", "silent" or "building". Only the builder's done record ends its
 * wait, never a look record: a builder runs its look many times while it fixes. A done record counts when it is newer than the
 * go and the builder's last start, so a builder sent back (a new start) is waited for until it says done again. `anchor` (from
 * `--since`): a done record older than it counts only once `WAIT_GRACE_MS` has passed after it with no new start. "silent": no
 * done record and nothing from the builder (its start, a look, a file change: `activity`) for `WAIT_SILENT_MS`, counted at the
 * earliest from `waited`, when the wait began.
 */
export function builderWaitState({ start = 0, goTime = 0, done = null, activity = 0, waited = 0, anchor = null, now = Date.now() }) {
  const floor = Math.max(goTime || 0, start || 0);
  const at = Date.parse(done?.at ?? "") || 0;
  if (at && at >= floor && (done.verdict === "pass" || done.verdict === "fail")) {
    if (anchor !== null && at < anchor && now < anchor + WAIT_GRACE_MS) return "building";
    return done.verdict;
  }
  const last = Math.max(start || 0, activity || 0, waited || 0);
  if (last && now - last >= WAIT_SILENT_MS) return "silent";
  return "building";
}

/**
 * The newest sign of a builder at work, in ms: its last look record, the pictures its look runs write, its option files, the
 * files the groundwork notes name for it and a plain app's look files.
 */
export async function builderActivity({ root, canvasDir, slug, id }) {
  const files = [path.join(canvasDir, "rounds", slug, `look-${id}.last.json`)];
  const options = [];
  const exploreDir = path.join(canvasDir, "project", "explore", slug);
  try {
    for (const page of readdirSync(exploreDir)) {
      const dir = path.join(exploreDir, page);
      if (!statSync(dir).isDirectory()) continue;
      for (const name of readdirSync(dir)) if (name.startsWith(`${id}.`)) options.push(path.join(dir, name));
    }
  } catch {}
  files.push(...options);
  try {
    const { directionFiles } = await import("./beside.mjs");
    files.push(...directionFiles({ root, canvasDir, slug, id, optionFiles: options }));
  } catch {}
  for (const ext of ["css", "js"]) files.push(path.join(root, "src", "looks", `${id.replace(/^\d+-/, "")}.${ext}`));
  const built = path.join(canvasDir, "evidence", slug, "built", id);
  try {
    for (const name of readdirSync(built)) files.push(path.join(built, name));
  } catch {}
  let newest = 0;
  for (const file of files) {
    try {
      newest = Math.max(newest, statSync(file).mtimeMs);
    } catch {}
  }
  return newest;
}

/* ------------------------------------------------------------------ a big exploration, built in rounds of pages */

/*
 * Directions over several pages are planned and given their go once, over every page in scope, and then built in rounds: the first
 * round draws only the main page in every direction, and each round after it adds the next pages of the confirmed list, with no
 * new question. The map keeps the drawn pages in `questions`, which every reader of the map draws, and the pages still to come in
 * `later`, in the confirmed order; `newPages` names the pages the current round added, for the builders' briefs.
 */
/** Pages each round after the first adds, unless the map says `pagesPerRound`. */
export const PAGES_PER_ROUND = 2;

/** Every page in scope, in the confirmed order: the pages drawn so far, then the pages kept for later rounds. */
/** What `--estimate` offered in the opening question: `rounds/explore-<slug>.estimate.json`, `{ at, pages, directions, asked }`. */
export const estimateRecordFile = (canvasDir, slug) => path.join(canvasDir, "rounds", `explore-${slug}.estimate.json`);
const readJsonSafe = (file) => {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return null;
  }
};
export const scopeOf = (map) => [...(Array.isArray(map?.questions) ? map.questions : []), ...(Array.isArray(map?.later) ? map.later : [])];

/** The map with every page in scope as a question, for the plan's checks, its print and its go. */
export const wholeScope = (map) => {
  const { later, ...rest } = map ?? {};
  return Array.isArray(later) && later.length ? { ...rest, questions: scopeOf(map) } : map;
};

/**
 * The map with only the pages whose plans are checked now. Built at once, every page in scope. Built in parts, the pages drawn so
 * far: before the go, the main page alone, since the pages of later parts are researched and planned while the first part is
 * built and checked when `--next-pages` adds them. `directions` false (no directions.json) keeps every page, as `firstRoundOf` does.
 */
export function planScope(map, { directions = true } = {}) {
  if (!directions || roundsOf(map) !== "parts" || scopeOf(map).length < 2) return wholeScope(map);
  if (Array.isArray(map?.later) && map.later.length) {
    const { later: _, ...drawn } = map;
    return drawn;
  }
  const main = mainPageOf(map?.questions);
  return main ? { ...map, questions: [main] } : map;
}

/** The pages of a map built in parts that are planned later: in scope, outside `planScope`, in the confirmed order. */
export const plannedLater = (map, options) => {
  const now = new Set((planScope(map, options).questions ?? []).map((one) => one?.id));
  return scopeOf(map).filter((one) => one && !now.has(one.id));
};

/** A page's address without its query or fragment, "/" for none. */
const pathOf = (route) => String(route ?? "").replace(/^[a-z][a-z0-9+.-]*:\/\/[^/]+/i, "").split(/[?#]/)[0] || "/";

/** The addresses whose page at rest shows as little as an empty state (explore-estimate.mjs `pagesShown`), read once per run. */
let emptyRoutes = new Set();

/**
 * The main page: the one at the app's opening address with nothing pressed, unless its picture shows as little as an empty state,
 * else the first page confirmed. `empty`: the addresses marked empty (the canvas's, read at the start of the command line).
 */
export function mainPageOf(questions, { empty = emptyRoutes } = {}) {
  const list = (questions ?? []).filter((one) => one && typeof one.id === "string");
  const opening = list.find(isOpeningPage);
  if (opening && !empty.has("/")) return opening;
  return list.find((one) => one !== opening) ?? list[0] ?? null;
}

/** A page at rest in this app: today's screen with nothing pressed, not another app's. */
const atRest = (one) => Boolean(one?.today) && !(one.today.steps ?? []).length && !one.today.app;
/** The app's opening page: its start address at rest (on a device app, the first screen after sign-in). */
const isOpeningPage = (one) => atRest(one) && pathOf(one.today.route) === "/";

/**
 * The page designed after the reference app's home: the main page, only when it is the app's opening page, or the page at rest
 * that stands in for an opening page marked empty. A step inside a flow, a new screen (`today: null`) or any other page takes
 * references of its own role, so a map without the opening page has none.
 */
export function homePageOf(questions, { empty = emptyRoutes } = {}) {
  const main = mainPageOf(questions, { empty });
  if (!main) return null;
  return isOpeningPage(main) || (empty.has("/") && atRest(main)) ? main : null;
}

import { ROUNDS, ROUND_LIMIT_MINUTES, estimateMinutes, estimateText, pagesShown, pagesShownText, roundsChoice } from "./explore-estimate.mjs";
export { FIRST_PAGE_MINUTES, ROUNDS, ROUND_LIMIT_MINUTES, estimateMinutes, roundsChoice } from "./explore-estimate.mjs";

/** How many directions a map plans: the first question's option count, else its plan's length. */
const directionCount = (map) => {
  const first = scopeOf(map)[0];
  return Number.isInteger(first?.options) ? first.options : Array.isArray(first?.plan) ? first.plan.length : 3;
};

/** "all" or "parts": the map's pick, else at once when the scope fits the limit and in parts when it does not. */
export function roundsOf(map) {
  if (ROUNDS.includes(map?.rounds)) return map.rounds;
  return roundsChoice({ pages: scopeOf(map).length, directions: directionCount(map) }).fits ? "all" : "parts";
}

/** `{ part, of }` for a map built in parts: which part the pages drawn so far make, of how many; null for a map built at once. */
export function partOf(map) {
  if (roundsOf(map) !== "parts") return null;
  const drawn = (map?.questions ?? []).length;
  const total = scopeOf(map).length;
  const per = pagesPerRound(map);
  return { part: 1 + Math.ceil(Math.max(0, drawn - 1) / per), of: 1 + Math.ceil(Math.max(0, total - 1) / per) };
}

/**
 * The map split for its first round when it plans directions over several pages and is built in parts: the main page drawn, every
 * other page kept in `later` in its confirmed order. A map built at once, already split, or of one page, comes back as it is, with
 * `staged: false`.
 */
export function firstRoundOf(map, { directions = true } = {}) {
  if (!directions || roundsOf(map) === "all" || (Array.isArray(map?.later) && map.later.length) || (map?.questions ?? []).length < 2) return { map, staged: false };
  const main = mainPageOf(map.questions);
  const rest = map.questions.filter((one) => one !== main);
  return { map: { ...map, questions: [main], later: rest, newPages: [main.id] }, staged: true, main: main.id, later: rest.map((one) => one.id) };
}

/** How many pages the next round adds. */
export const pagesPerRound = (map) => (Number.isInteger(map?.pagesPerRound) && map.pagesPerRound > 0 ? map.pagesPerRound : PAGES_PER_ROUND);

/** The map with the next pages of `later` drawn: `{ map, added }`, `added` empty when every page in scope is drawn already. */
export function nextPagesOf(map) {
  const later = Array.isArray(map?.later) ? map.later : [];
  if (later.length === 0) return { map, added: [] };
  const take = later.slice(0, pagesPerRound(map));
  const { later: _, ...rest } = map;
  const left = later.slice(take.length);
  return { map: { ...rest, questions: [...(map.questions ?? []), ...take], ...(left.length ? { later: left } : {}), newPages: take.map((one) => one.id) }, added: take.map((one) => one.id) };
}

/**
 * The pages `--next-pages` adds, planned from directions.json and checked the way the go checked the first part's: `{ map,
 * problems }`, `map` holding the added pages' plans. A page no direction plans yet is one line naming what it still lacks; the plan
 * checks and the map's own checks run once every added page is planned. Without directions the map's own plans are checked.
 */
export function nextPagesPlan({ step, directions = null, root, canvasDir, slug, option = TODAY_OPTION, devices = {}, adapter }) {
  const added = new Set(step.added);
  const { later: _, ...drawnAndAdded } = step.map;
  let map = drawnAndAdded;
  const problems = [];
  if (Array.isArray(directions) && directions.length) {
    const made = plansFromDirections(directions, wholeScope(step.map), { slug, only: step.added, root });
    for (const id of step.added.filter((page) => !made.pages.includes(page)))
      problems.push(
        `${id} has no plan yet: keep its references in design-canvas/evidence/${slug}/references/${id}/ with notes.md (at least ${REFERENCE_FLOOR} screens of each direction's product, ` +
          `each named in directions.json with "page": "${id}", "kind" and "job"), then write each direction's "pages"."${id}" ("answers", "screen", "states", "pattern")`,
      );
    if (problems.length || made.problems.length) return { map: step.map, problems: [...problems, ...made.problems] };
    map = mapWithPlans(drawnAndAdded, made.plans);
    problems.push(...byDirection(planProblems(map, { root, canvasDir, slug, option }).problems, map, made.directions));
  }
  problems.push(...mapProblems({ ...map, questions: (map.questions ?? []).filter((one) => added.has(one?.id)) }, { root, slug, devices, adapter }));
  const left = Array.isArray(step.map.later) && step.map.later.length ? { later: step.map.later } : {};
  return { map: { ...map, ...left }, problems };
}

/**
 * The line that says where an exploration built in parts stands and what comes next, said in the hand-over as "part K of N"; null
 * for a map built at once.
 */
export function stageLine(map, { tool, slug }) {
  const at = partOf(map);
  if (!at || at.of < 2) return null;
  const later = Array.isArray(map?.later) ? map.later.map((one) => one?.id).filter(Boolean) : [];
  const drawn = (map.questions ?? []).map((one) => one.id);
  const fresh = Array.isArray(map?.newPages) && map.newPages.length ? map.newPages : drawn;
  if (later.length === 0) return `Part ${at.of} of ${at.of}: this round adds ${fresh.join(", ")}, and every confirmed page is in it now. Say "part ${at.of} of ${at.of}, the last" in the hand-over.`;
  const next = later.slice(0, pagesPerRound(map));
  return (
    `Part ${at.part} of ${at.of}: this round draws ${fresh.join(", ")}; ${later.length} confirmed page(s) follow (${later.join(", ")}). ` +
    `Say "part ${at.part} of ${at.of}" in the hand-over, with what follows: part ${at.part + 1} adds ${next.join(", ")}. Now write the hand-over as a short message (its link, "part ${at.part} of ${at.of}", and that part ${at.part + 1}, ${next.join(", ")}, is being built now), then, in this same turn, with no question and without waiting for a reply, run ${tool} --canvas ${slug} --next-pages: it checks the plans of ${next.join(", ")}, written while this part was built (a page that still lacks one is named, and its plan is finished first), adds them and starts their builders. The reviewer looks at this part while the next is built; the turn ends only after the last part's hand-over.`
  );
}

/* An exploration's frames are whole pages; a question whose reviewer asked for the first screen only says `screenful: true`. */
export const wholePages = (question) => question?.screenful !== true;

/** The slack a picture may be shorter than its page by (pixels): rounding and a scrollbar's few pixels are no cut. */
const CUT_SLACK = 2;

/**
 * The frames of a round whose picture cuts the page: the capture recorded how tall the whole page is (`pageH`) and the picture is
 * shorter, on a question that did not ask for the first screen only. One line per frame. `shots` is the manifest's list.
 */
export function cutPageLines({ explorations = [], reference = { screens: [] }, built = [], shots = [] }) {
  const questionOf = new Map();
  const byId = new Map(built.map((question) => [question.id, question]));
  for (const group of explorations) for (const screen of group.screens ?? []) questionOf.set(screen.id, byId.get(group.question ?? group.id));
  for (const screen of reference.screens ?? []) questionOf.set(screen.id, byId.get(String(screen.id).replace(/-today$/, "")));
  const lines = [];
  for (const shot of shots) {
    if (!questionOf.has(shot?.screenId)) continue;
    const question = questionOf.get(shot.screenId);
    if (question && !wholePages(question)) continue;
    if (!Number.isFinite(shot.pageH) || !Number.isFinite(shot.h) || shot.pageH <= shot.h + CUT_SLACK) continue;
    lines.push(
      `the frame ${shot.screenId} cuts the page: it shows ${Math.round(shot.h)} px of ${Math.round(shot.pageH)} px; an exploration shows the whole page unless the reviewer asked for the first screen ("screenful": true on the question)`,
    );
  }
  return lines;
}

/**
 * The questions that move together because their options each span several key screens: two questions with an option of the
 * same id (the same option file name in each page's folder) are one look across several pages. `idsOf(question)` lists a
 * question's option ids. Returns, per question id, the ids of every question it moves with, itself included, in map order; a
 * question that shares no option is alone. Derived from the option files, so the map needs no field for it.
 */
export function optionLinks(questions, idsOf) {
  const parent = new Map(questions.map((one) => [one.id, one.id]));
  const root = (id) => {
    let at = id;
    while (parent.get(at) !== at) at = parent.get(at);
    return at;
  };
  const holder = new Map();
  for (const question of questions)
    for (const id of idsOf(question)) {
      if (!holder.has(id)) holder.set(id, question.id);
      else if (root(holder.get(id)) !== root(question.id)) parent.set(root(question.id), root(holder.get(id)));
    }
  return new Map(questions.map((one) => [one.id, questions.filter((other) => root(other.id) === root(one.id)).map((other) => other.id)]));
}

/**
 * The anchor of a round's section on the Exploration tab: the first section, in the order the tab lays them out, that holds one of
 * the round's frames. `anchors` is `canvasSectionAnchors(declaration)` and `groups` is `layoutExplorations(declaration).groups`
 * (core/anchors.ts, core/graph-layout.ts), so the anchor is the one the canvas itself resolves from the address. Null when no
 * section holds one of `screenIds`.
 */
export function roundSection({ anchors, groups, screenIds }) {
  const own = new Set(screenIds);
  const group = groups.find((one) => (one.nodes ?? []).some((node) => own.has(node.screen?.id)));
  if (!group) return null;
  return anchors.find((one) => one.view === "explore" && one.group === group.id)?.anchor ?? null;
}

/** A canvas's address on the canvas server `link` (`http://.../design-canvas`), at a section's anchor when there is one. */
export function canvasAt(link, slug, anchor) {
  const base = `${link.replace(/\/+$/, "")}/${slug}`;
  return anchor ? `${base}#${anchor}` : base;
}

/**
 * Where the reviewer lands after a round ready for review: `rounds/<slug>/round-link.json`, `{ at, hash }`, the time the round
 * passed and the anchor its link ends in. The mod's Open reads it for the round that just ended (`hooks/canvas-mod.tsx`).
 */
export const roundLinkFile = (canvasDir, slug) => path.join(canvasDir, "rounds", slug, "round-link.json");

/**
 * The hand-over of a part not yet sent: `rounds/hand-over-pending.json`, `{ [slug]: { line, part, of, at } }`. One fixed file for
 * every canvas, so the hook that reads it before each tool call costs one stat when there is none (`handOverGuard` in hook.mjs,
 * which names the same path and clears a slug's record once the session's own text holds the line).
 */
export const pendingHandOverFile = (canvasDir) => path.join(canvasDir, "rounds", "hand-over-pending.json");

/** Records the hand-over line printed for a part; a failed write leaves the printed line as the only hand-over. */
export function writePendingHandOver({ canvasDir, slug, line, part, of }) {
  try {
    const file = pendingHandOverFile(canvasDir);
    const records = readJsonSafe(file);
    const others = records && typeof records === "object" && !Array.isArray(records) ? records : {};
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, `${JSON.stringify({ ...others, [slug]: { line, part, of, at: new Date().toISOString() } }, null, 2)}\n`);
  } catch {
    /* Nothing pending: the printed line stays. */
  }
}

/**
 * The anchor of this round's first question section on the Exploration tab, from the declaration as the canvas loads it. Null
 * when the declaration or the core cannot be read: the link is then the canvas itself.
 */
export async function roundAnchor({ canvasDir, slug, screenIds }) {
  try {
    const { declarationFor, importCore, loadDeclarations } = await import("./declarations.mjs");
    const found = declarationFor(await loadDeclarations(canvasDir), slug);
    const [anchorsModule, layoutModule] = await Promise.all([importCore("anchors.ts", canvasDir), importCore("graph-layout.ts", canvasDir)]);
    if (!found.declaration || !anchorsModule || !layoutModule) return null;
    return roundSection({
      anchors: anchorsModule.canvasSectionAnchors(found.declaration),
      groups: layoutModule.layoutExplorations(found.declaration).groups,
      screenIds,
    });
  } catch {
    return null;
  }
}

/**
 * The frames of a round, from the map and the checked options (`lintCanvas`): one panel per question (and per state group), an option
 * per file, a frame per drawn state, the real screens around the options (`context`) as rows with no verdicts, and, on a question
 * that compares, the reference flow of today's frames its options switch to. `built` is the questions with option files, `rel` makes
 * a file project-relative, `sticky` draws an option's pros and cons. Returns `{ explorations, reference, frameOf }`, where `frameOf`
 * maps each option frame to the question, option and state it draws.
 */
export function roundFrames({ slug, map, built, options: all, native = false, capabilities, devices = {}, rel = (file) => file, sticky = () => undefined }) {
  /* Every frame of a question is on its device: a phone app's are phone frames at the canvas's size, or tablet frames for a
     tablet question (the map check allows one once the settings name a tablet), sized by the device; on the web, a question
     naming a device gives it to each frame it makes, at that device's size unless the question names its own. */
  /* A foldable's question carries its fold to each frame, so the device capture takes the frame only while the phone is folded so. */
  const deviceOf = (question) => ({
    ...(native ? { device: question.device === "tablet" ? "tablet" : "phone" } : QUESTION_DEVICES.includes(question.device) ? { device: question.device } : {}),
    ...(FOLDS.includes(question.fold) ? { fold: question.fold } : {}),
  });
  const sizeOf = (question) => (native ? question.viewport : questionViewport(question, devices));
  const sized = (question) => (sizeOf(question) ? { viewport: sizeOf(question) } : {});
  const lowerFirst = (text) => text.replace(/^[A-Z](?![A-Z])/, (letter) => letter.toLowerCase());
  /* Inside the real screen by the platform's capability when given (`capabilities.slot`), else as before: never on a phone. */
  const slotted = (question) => slottedIn(question, capabilities ?? native);
  const withQuery = (page, question, option, state) => `${page}${page.includes("?") ? "&" : "?"}explore=${slug}/${question.id}/${option.id}&state=${state}`;
  /* A page of its own: today's option route, or on a stack whose page slot draws it (`capabilities.address` "query") the page it
     stands for, or the app's first page, with the option named in its query. */
  const byQuery = !native && capabilities?.address === "query";
  const route = (question, option, state) =>
    slotted(question)
      ? withQuery(question.today.route, question, option, state)
      : byQuery
        ? withQuery(optionPageAt(question, option, native) || "/", question, option, state)
        : `${optionPageAt(question, option, native).replace(/\/+$/, "")}/design-canvas/explore/${slug}/${question.id}/${option.id}?state=${state}`;
  /* Questions that name the same today's surface share its one frame: two identical frames would be the same picture twice. */
  const compares = showsToday;
  /* On the web every frame of an exploration is the whole page (the options, their states, the Today frame, the context screens),
     unless the question asks for the first screen only (`screenful`); a state may still say `fullPage: false`, and the round then
     refuses the picture when the page runs past it. A phone's frames keep the capture's one screen unless asked. */
  const wholeFrame = (question, own) => (native ? (typeof own === "boolean" ? own : question.today?.fullPage === true) : wholePages(question) && own !== false);
  const todayKey = (question) => {
    if (!compares(question)) return null;
    const { app = null, route, steps = [], network = [], within = [], animated = false, relaunchAfter = false } = question.today;
    const size = sizeOf(question);
    return JSON.stringify([app, route, steps, networkKey(network), within, animated, wholeFrame(question, question.today.fullPage), relaunchAfter, deviceOf(question).device ?? "desktop", size ? [size.w, size.h] : null, deviceOf(question).fold ?? null]);
  };
  const todayIds = new Map();
  for (const question of built) if (compares(question) && !todayIds.has(todayKey(question))) todayIds.set(todayKey(question), `${question.id}-today`);
  const todayOf = (question) => (compares(question) ? todayIds.get(todayKey(question)) : null);
  /** The state each generated frame draws, for the check on options that repeat each other's pictures. */
  const frameOf = new Map();
  /* A state's `group` draws it in a panel of its own under the question's heading: a refined option's many states never land in one
     long panel. The states with no group, or the first group, stay in the question's own panel. */
  const groupsOf = (question) => [...new Set(question.states.map((state) => state.group ?? ""))];
  const groupId = (text) => text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  /* The frames of a one-option panel, named by their states: such a name can repeat a frame elsewhere on the canvas. */
  const namedByState = new Map();
  /* On a foldable, one page's two folds are two questions with the same states: each frame's name says its fold, after the words
     it already has, unless they name the fold already (a surface such as "Library, Unfolded"). */
  const FOLD_WORD = { unfolded: ["Unfolded", /\bunfolded\b/i], folded: ["Folded", /(?<!un)\bfolded\b/i] };
  const foldNamed = (question, text) => {
    const [word, named] = FOLD_WORD[question.fold] ?? [];
    return word && !named.test(text) ? `${text}, ${word}` : text;
  };
  /* Options that each span several key screens (the same option ids in two or more questions) are drawn by option: every frame
     names its option, and the Exploration tab gives each option a section of its own (`layoutExplorations`). */
  const links = optionLinks(built, (question) => all.filter((option) => option.question === question.id).map((option) => option.id));
  const shared = (question) => (links.get(question.id)?.length ?? 0) > 1;
  const takeOf = (option) => (all.some((one) => one.question === option.question && one.id === option.fields.from && one.id !== option.id) ? option.fields.from : null);
  const explorations = built.flatMap((question) => {
    const options = all.filter((option) => option.question === question.id);
    return groupsOf(question).map((group, groupIndex) => {
      const panelSurface = group ? `${question.surface}: ${group}` : question.surface;
      const screens = [];
      for (const option of options) {
        const base = `${question.id}-${option.id}`;
        const drawn = drawnStates(question, option.states).filter((state) => (state.group ?? "") === group);
        const head = groupIndex === 0 ? base : drawn[0] ? `${base}-${drawn[0].id}` : base;
        drawn.forEach((state, index) => {
          const id = index === 0 ? head : `${base}-${state.id}`;
          frameOf.set(id, { question: question.id, option: option.id, state: state.id, label: state.label });
          screens.push({
            id,
            /* With options to choose between, an option's row starts with its name; one option's frames are its states, each named. */
            /* Drawn by option, the section names the option, so its first frame here is named by the page it shows. */
            label: foldNamed(question, index === 0 && shared(question) ? panelSurface : index === 0 && options.length > 1 ? option.fields.label : state.label),
            note: index === 0 && groupIndex === 0 ? option.fields.note : `${option.fields.label}: ${lowerFirst(state.label)}`,
            route: route(question, option, state.id),
            /* A new take names the option it was made from (`from` in its option file): it is drawn as a row in that option's section. */
            ...(shared(question) ? { byOption: { id: option.id, label: option.fields.label, ...(takeOf(option) ? { from: takeOf(option) } : {}) } } : {}),
            ...deviceOf(question),
            /* Today's steps reach the screen; a step that waits for words is left out, because an option that opens its own layer is
               the surface those words would be looked for on. The option's own mark below proves the frame arrived. */
            ...(slotted(question) && question.today.steps?.some((step) => !("waitText" in step)) ? { steps: question.today.steps.filter((step) => !("waitText" in step)) } : {}),
            /* Today's data rules too: the real screen around the option reads the same answers. */
            ...(slotted(question) && question.today.network?.length ? { network: question.today.network } : {}),
            source: [rel(option.file), ...(slotted(question) ? [question.slot.replace(/:\d+$/, "")] : [])],
            /* The option page marks what it rendered, so this proves the option drew this state and drew something. A part of a
               page in a frame sized to it is small by nature, so the blank floor (bytes) does not judge it: the claim does. */
            /* A state that draws nothing in its slot (`nothing`: the element is gone, the real screen shows) proves itself by the slot's
               mark being there; every other state by the mark holding something. */
            expectSelector: `[data-explore-state="${slug}/${question.id}/${option.id}:${state.id}"]${state.nothing && slotted(question) ? "" : ":not(:empty)"}`,
            sparse: true,
            ...(compares(question) ? { redesigns: todayOf(question) } : {}),
            ...sized(question),
            ...(state.animated ? { animated: true } : {}),
            ...(state.loading ? { loading: true } : {}),
            ...(wholeFrame(question, state.fullPage) ? { fullPage: true } : {}),
            ...(state.relaunchAfter ? { relaunchAfter: true } : {}),
            ...(index === 0 ? (groupIndex === 0 && question.notes ? { sticky: sticky(option.fields) } : {}) : { under: head }),
          });
          /* A fold's frame repeats its state's name in every option: named after its option too when the name repeats. */
          if (options.length === 1 || (index === 0 && shared(question)) || question.fold) namedByState.set(screens.at(-1), option.fields.label);
        });
      }
      /* The real screens around the options, in the question's own panel: before them or after them, as the flow runs. */
      const around = contextScreens(question);
      const contextFrame = (one) => ({
        id: `${question.id}-${one.id}`,
        label: foldNamed(question, one.label),
        note: "The app as it is, shown for the whole flow",
        ...deviceOf(question),
        ...todayFrame({ route: one.route, steps: one.steps, expect: one.expect, animated: one.animated, fullPage: !native && wholePages(question) }, { native }),
        ...(one.repeats ? { repeats: one.repeats } : {}),
        context: true,
        ...sized(question),
      });
      return {
        id: groupIndex === 0 ? question.id : `${question.id}-${groupId(group)}`,
        ...(groupIndex > 0 ? { question: question.id } : {}),
        /* Every named group heads its panel, the first one too. */
        surface: group ? `${question.surface}: ${group}` : question.surface,
        title: question.title,
        note: question.note,
        round: map.round ?? 1,
        ...(compares(question) ? { original: todayOf(question) } : {}),
        screens: groupIndex === 0 && screens.length > 0 ? [...around.start.map(contextFrame), ...screens, ...around.end.map(contextFrame)] : screens,
      };
    }).filter((exploration) => exploration.screens.length > 0);
  });
  /* The reference flow's id never equals a frame's id: a page named like its canvas (canvas "records", page "records") has the frame
     "records-today", so the flow takes another name then. */
  const frameIds = new Set([...explorations.flatMap((one) => one.screens.map((screen) => screen.id)), ...built.map((question) => `${question.id}-today`)]);
  const reference = {
    id: frameIds.has(`${slug}-today`) ? `${slug}-originals` : `${slug}-today`,
    title: "Original",
    note: "The original app, the before of every option",
    reference: true,
    edges: [],
    screens: built
      .filter((question) => compares(question) && todayOf(question) === `${question.id}-today`)
      .map((question) => {
        /* What today's screen is made of, as far as the map knows: the files its questions' slots sit in. */
        const slots = [...new Set(built.filter((one) => slotted(one) && todayOf(one) === `${question.id}-today`).map((one) => one.slot.replace(/:\d+$/, "")))];
        return {
          id: `${question.id}-today`,
          label: foldNamed(question, question.surface),
          note: "The original app, as every option's switch shows it",
          ...deviceOf(question),
          ...todayFrame({ ...question.today, fullPage: wholeFrame(question, question.today.fullPage) }, { native }),
          ...sized(question),
          ...(slots.length ? { source: slots } : {}),
        };
      }),
  };
  /* A frame's name is one of a kind on the canvas: a one-option frame whose state name another frame already carries (a context
     screen, another panel's state) is named after its option too, so Find and the review row tell the two apart. */
  const count = new Map();
  for (const screen of [...explorations.flatMap((one) => one.screens), ...reference.screens]) count.set(screen.label, (count.get(screen.label) ?? 0) + 1);
  for (const [screen, optionLabel] of namedByState) if (count.get(screen.label) > 1) screen.label = `${optionLabel}: ${screen.label}`;
  return { explorations, reference, frameOf };
}

/**
 * The states a round draws of one option, in the map's order: its main state (the map's first) only, whatever else its file
 * renders, until the panel is refined to one option (`options: 1`) or the reviewer asks for every state (`allStates: true`).
 */
export function drawnStates(question, rendered) {
  const every = question.options === 1 || question.allStates === true;
  return question.states.filter((state, at) => (every || at === 0) && rendered.includes(state.id));
}

/**
 * The problems a preflight printed, for the round's list of lines to fix: the lines under its checks, never its notes, which
 * advise and fail nothing (a project with no locale files is told how claims were judged, and has nothing to fix).
 */
export function preflightFixLines(output) {
  const lines = String(output ?? "").split("\n");
  const notes = lines.findIndex((line) => /^notes:\s*$/.test(line.trim()));
  return (notes === -1 ? lines : lines.slice(0, notes)).filter((line) => /^\s+- /.test(line));
}

/** An option file's name without its extension, as a plan's `option` names it. */
const OPTION_NAME = /^\d+-[a-z0-9]+(?:-[a-z0-9]+)*$/;

/**
 * The option names of each question, as one look across several pages is known: its option files once they exist, else the
 * names its plans give (`option` on every plan entry). `filesOf(question)` lists the file names without their extension.
 */
export function optionNamesOf(map, filesOf = () => []) {
  return new Map(
    (map.questions ?? []).map((question) => {
      const files = filesOf(question);
      if (files.length > 0) return [question.id, files];
      const named = (question.plan ?? []).map((one) => one?.option);
      return [question.id, named.length > 0 && named.every((one) => typeof one === "string" && one) ? named : []];
    }),
  );
}

/** A look's name for the reviewer, from its option file's name: "2-paper-ledger" is "Paper Ledger". */
const lookName = (name) =>
  String(name)
    .replace(/^\d+-/, "")
    .split("-")
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");

/** The most states of one option a panel draws: past it, the states are grouped into panels of their own. */
export const PANEL_STATES = 8;

/** The text the reviewer reads in chat. Plain words, one block per question. `native`: a phone app, whose device gives the size. */
export function mapText(map, { devices = {}, native = false, names = new Map() } = {}) {
  /* One look across several pages (the same option names in two or more questions) is drawn one section per look, so it is
     printed once, with the pages it covers; every other question is one panel, its options listed under it. */
  const links = optionLinks(map.questions, (question) => names.get(question.id) ?? []);
  const groups = [...new Set(map.questions.map((question) => (links.get(question.id) ?? [question.id]).join(" ")))].map((ids) => ids.split(" "));
  const spanning = groups.filter((ids) => ids.length > 1);
  const looksOf = (ids) => [...new Set(ids.flatMap((id) => names.get(id) ?? []))];
  const head = [
    ...spanning.map((ids) => `${looksOf(ids).length} look(s) across ${ids.length} pages, one section per look`),
    ...(groups.length > spanning.length ? [`${groups.length - spanning.length} question(s), one panel each`] : []),
  ];
  const lines = [`${map.title}: ${head.join("; ")}`, ""];
  const inLook = new Set(spanning.flat());
  for (const [at, question] of map.questions.entries()) {
    lines.push(`${at + 1}. ${question.surface}: ${question.title}`);
    lines.push(`   ${question.note}`);
    lines.push(`   You asked for: ${question.asked}`);
    if (question.references?.length) lines.push(`   What you pointed at: ${question.references.join(", ")}`);
    if (inLook.has(question.id)) lines.push(`   ${question.options} options, each one of the looks listed after the pages`);
    else {
      lines.push(`   ${question.options} options`);
      for (const [n, one] of (question.plan ?? []).entries()) {
        /* A requirement plan is shown in two or three short lines; the whole plan only when the reviewer asks for it (--plan). */
        if (hasPlan(one)) for (const [k, line] of planShortLines(one).entries()) lines.push(k === 0 ? `   ${n + 1}. ${line}` : `      ${line}`);
        else lines.push(`   ${n + 1}. ${one.answers}${one.from ? ` (from ${one.from})` : ""}`);
      }
    }
    if (question.notes) lines.push("   A note of pros and cons beside each option");
    if (native && QUESTION_DEVICES.includes(question.device))
      lines.push(`   On the ${question.device}: every frame of this panel is filed under the ${question.device === "phone" ? "Phone" : "Tablet"} tab, at the ${question.device}'s own size`);
    else if (QUESTION_DEVICES.includes(question.device)) {
      const size = questionViewport(question, devices);
      lines.push(`   On the ${question.device}, at ${size.w} by ${size.h}: every frame of this panel is filed under the ${question.device === "phone" ? "Phone" : "Tablet"} tab`);
    }
    if (FOLDS.includes(question.fold))
      lines.push(`   On the ${question.fold} phone: every frame of this panel is taken on its ${question.fold === "folded" ? "outer" : "inner"} screen, while the phone is ${question.fold}`);
    if (question.inside) lines.push(`   The options sit inside: ${question.inside} (drawn in each option, not built into the app)`);
    lines.push(
      `   Original: ${question.today ? `${question.today.route}${question.today.app ? ` on the app "${question.today.app}"` : ""}, ${question.standalone ? "the options on a page of their own" : "the options drawn inside it"}${showsToday(question) ? ", photographed as it is today: each option's switch flips to it" : ""}` : "nothing like it in the original product"}`,
    );
    if (!native) lines.push(wholePages(question) ? `   Every frame shows the whole page` : `   Every frame shows the first screen only, as asked`);
    const around = contextScreens(question);
    if (around.start.length) lines.push(`   Shown before the options, as the app has them: ${around.start.map((one) => one.label).join(", ")}`);
    if (around.end.length) lines.push(`   Shown after the options, as the app has them: ${around.end.map((one) => one.label).join(", ")}`);
    if (question.reuse.length) lines.push(`   Reused as it is: ${question.reuse.map((one) => one.what).join(", ")}`);
    lines.push(question.options === 1 || question.allStates ? `   States, every one drawn:` : `   States (this round draws each option in the first; the one you like gets them all):`);
    for (const state of question.states)
      lines.push(`   - ${state.label}${state.new ? " (new: nothing in today's code does this)" : ` (${state.source})`}${state.group ? `, in the "${state.group}" panel` : ""}`);
    if (question.cases?.length) {
      const labelOf = new Map([...(question.context ?? []).map((one) => [one.id, `${one.label} (as the app has it)`]), ...question.states.map((state) => [state.id, state.label])]);
      lines.push("   The cases you named, and where each is shown:");
      for (const one of question.cases) lines.push(`   - ${one.case}: ${(one.states ?? []).map((id) => labelOf.get(id) ?? id).join(", ")}`);
    }
    lines.push("");
  }
  /* Each look once: its name and the pages it covers, what it does on each page, then where it comes from and how it differs. */
  for (const ids of spanning) {
    const pages = ids.map((id) => map.questions.find((one) => one.id === id));
    lines.push(`The looks, each across ${pages.map((one) => one.surface).join(", ")}:`);
    for (const [n, name] of looksOf(ids).entries()) {
      const plans = pages.map((question) => [question, question.plan?.[(names.get(question.id) ?? []).indexOf(name)]]).filter(([, one]) => one);
      lines.push(`${n + 1}. ${lookName(name)}, on ${plans.map(([question]) => question.surface).join(", ")}`);
      for (const [question, one] of plans) lines.push(`   ${question.surface}: ${String(one.answers ?? "").trim()}`);
      const first = plans.find(([, one]) => hasPlan(one))?.[1];
      if (first) for (const line of planShortLines(first).slice(1)) lines.push(`   ${line}`);
    }
    lines.push("");
  }
  return lines.join("\n").trimEnd();
}

/* ------------------------------------------------------------------ the requirement plan of each option */

/*
 * Each entry of a question's `plan` is the agent's own requirement plan for one option, written before the option is built, so the
 * option is designed from requirements and references rather than improvised in code. Beside `answers` (the idea, one sentence),
 * six parts are required:
 *   differs     what the option is and how it differs from the other options
 *   screen      the screen from top to bottom: [{ part, does }], every part and control and what it does
 *   states      { <state id>: how this option shows it } for every state the question lists, and `edges` (optional) for edge cases
 *   reuse       [{ what, file }]: the product's parts and files the option builds from
 *   references  [{ ref, of, takes }]: a kept reference (a file in design-canvas/evidence/<slug>/, or one of the question's
 *               `references`), which screen of which product it is, and exactly what is taken from it; or { none } saying that
 *               none exist after asking
 *   look        { case: "new look" | "product look", font, icons, illustrations, color }: named, from the product or a real library
 * The checks below are mechanical and count only what a reader could act on: listed parts, the map's own state ids, files that
 * exist, kept references and named fonts and icon sources, with a floor of words that a five-word plan cannot meet.
 */

/** The six required parts of a requirement plan, as a `plan` entry writes them. */
export const PLAN_PARTS = ["differs", "screen", "states", "reuse", "references", "look"];
/** How each part is named in a refusal. */
const PART_NAMES = {
  differs: 'how it differs from the other options ("differs")',
  screen: 'the screen top to bottom ("screen")',
  states: 'every state and edge case ("states")',
  reuse: 'the product parts it reuses ("reuse")',
  references: 'its references and what is taken from each ("references")',
  look: 'its look, named ("look")',
};
/**
 * The floors a plan is held to: words in the whole plan and in each part, the parts of the screen, and the share of distinct words,
 * which repeated filler cannot reach. The good plans these were set from run about 260 to 600 words an option; the rejected ones 5 to 80.
 */
export const PLAN_FLOOR = { words: 150, differs: 12, parts: 3, does: 6, state: 6, edge: 5, of: 2, takes: 6, color: 3, variety: 0.3 };
/** A page plan written from directions.json is held to the same floor as one written by hand: a shorter plan built worse designs. */
export const DIRECTIONS_FLOOR = { ...PLAN_FLOOR };
export const LOOK_CASES = ["new look", "product look"];

const wordsOf = (text) => String(text ?? "").split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word));
const squeezed = (text) => String(text ?? "").toLowerCase().replace(/\s+/g, " ").trim();
const firstSentence = (text) => {
  const clean = String(text ?? "").replace(/\s+/g, " ").trim();
  const end = clean.search(/[.;](?:\s|$)/);
  return end > 0 ? clean.slice(0, end) : clean;
};
/** Emoji, as a plan or an option would draw them: pictographs and flags, never the legal marks. */
export const EMOJI = /(?![©®™])[\p{Extended_Pictographic}\p{Regional_Indicator}]/u;
/* A look that names a drawing of the agent's own, or emoji, in place of a library's or the product's. */
const SELF_DRAWN = /emoji|self[- ]?drawn|hand[- ]?drawn|drawn (?:by hand|by the agent|in the option)|(?:custom|inline|own) svg|unicode (?:symbol|character|glyph)/i;
/* Words that make a drawing the agent's own whoever else the clause names. */
const AGENT_DRAWN = /self[- ]?drawn|drawn (?:by the agent|in the option)|\bby the agent\b/i;
/* Words that add pictures rather than keep the product's. */
const ADDED = /\b(?:new|added|adds?|adding|extra|more|replac\w*|instead)\b/i;

/**
 * Whether a look's words name emoji or drawn pictures of the agent's own. Read clause by clause: a clause that says the pictures
 * are the product's own (the product's, the app's or `product`'s by name, today's, or what it already shows) and adds none
 * names the product's pictures, which the option keeps; any other clause naming emoji or a drawing is refused, as is an emoji
 * character anywhere.
 */
export function namesOwnDrawing(text, product = "") {
  const words = String(text ?? "");
  if (EMOJI.test(words)) return true;
  if (!SELF_DRAWN.test(words)) return false;
  /* Read as a whole: "the category emoji each person picked, the product's own" names the product's pictures, wherever in the
     line it says whose they are; a line that also adds pictures, or has the agent draw them, does not. */
  return AGENT_DRAWN.test(words) || ADDED.test(words) || !productOwned(words, product);
}

/** Whether a look's words say the thing is the product's own: the product's, the app's or `product`'s by name, today's, or what it already shows. */
export function productOwned(text, product = "") {
  const name = String(product ?? "").trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const owner = new RegExp(`\\b(?:the product|the app|today)(?:'s|\u2019s)|\\bproduct(?:'s|\u2019s)|\\balready (?:shows?|has|uses|draws)\\b|\\bas today\\b|\\bkept from today\\b${name ? `|\\b${name}(?:'s|\u2019s)` : ""}`, "i");
  return owner.test(String(text ?? ""));
}

/** A file of the project a look's words name (`src/app.html`, `icons.js`), when it exists under `root`. */
function namesProjectFile(text, root) {
  if (!root) return false;
  return [...String(text ?? "").matchAll(/[\w./-]+\.[a-z0-9]{1,5}\b/gi)].some((hit) => existsSync(path.join(root, hit[0])));
}
/** Whether a look's "sources" lists an icon set with the page it was found on. */
const listsIconSource = (look) =>
  (Array.isArray(look?.sources) ? look.sources : []).some(
    (entry) => typeof entry?.what === "string" && /\bicons?\b/i.test(entry.what) && typeof entry?.found === "string" && entry.found.trim(),
  );

/* Words that name no font or icon source on their own. */
const GENERIC = new Set(
  "the a an and or of for with in by from its it is google fonts font family system default sans serif sans-serif monospace mono product product's products own same as today none icons icon pack set library libraries fill filled outline outlined regular bold light thin app apps ios android web native standard any tbd".split(
    " ",
  ),
);

/** A proper name in the text: a word starting with a capital or a digit that is not a generic word ("Inter", "Phosphor Fill", "SF Pro"). */
const namesSomething = (text) => wordsOf(text).some((word) => /^[\p{Lu}\p{N}]/u.test(word) && !GENERIC.has(word.toLowerCase().replace(/[^\p{L}\p{N}'-]/gu, "")));

/* Words that stand in for a plan. */
const FILLER = /\blorem\b|\bipsum\b|\bTBD\b|\bTODO\b|\bFIXME\b|\bXXX\b/;

/** How much two sentences say the same: the share of their meaningful words they have in common (0 to 1). */
const MEANINGLESS = new Set("a an the and or of for to in on with by from as at is are it its this that these those each every one option direction screen page user users".split(" "));
export function overlap(a, b) {
  const set = (text) => new Set(wordsOf(text).map((word) => word.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "")).filter((word) => word.length > 2 && !MEANINGLESS.has(word)));
  const x = set(a);
  const y = set(b);
  if (x.size === 0 || y.size === 0) return 0;
  return [...x].filter((word) => y.has(word)).length / Math.min(x.size, y.size);
}
/** Two "differs" that share this much say the same; two "takes" from one reference that share this much take the same thing. */
export const SAME_WORDS = 0.6;
export const SAME_TAKE = 0.5;

/** What the label refusal suggests instead of a coined name. */
export const LABEL_HINT = 'name what it does, for example "Map first" or "Activity as a table"; a coined name tells the reviewer nothing';
/** A word's stem as labels are compared with their plans: lowercase letters and digits, a common ending taken off. */
const stemOf = (word) => {
  const plain = String(word).toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
  const cut = plain.replace(/(?:ations?|ings?|ed|es|ly|s)$/u, "");
  return cut.length >= 4 ? cut : plain;
};
/** The words of a label or a plan that carry meaning: four letters or more, numbers and small words left out. */
const contentStems = (text) =>
  wordsOf(text)
    .map((word) => word.replace(/[^\p{L}\p{N}]/gu, ""))
    .filter((word) => word.length >= 4 && !/^\p{N}+$/u.test(word))
    .map(stemOf);

/**
 * Why an option's label tells a stranger nothing, or null: a label says in plain words what the option does, two to six words built
 * from ordinary words of its own plan (`texts`: its note, differs, answers and screen parts). A reference may follow the plain
 * words ("Map first, after Shopify"): only the words before it are judged.
 */
export function labelProblem(label, texts = []) {
  const shown = String(label ?? "").trim();
  if (!shown) return null;
  const plain = shown.split(/,\s*after\b|\(after\b|\s+after\s+(?=\p{Lu})/u)[0].trim();
  const count = wordsOf(plain).length;
  if (count < 2) return `the label "${shown}" is one word: ${LABEL_HINT}`;
  if (count > 6) return `the label "${shown}" is ${count} words, more than the six a label holds: ${LABEL_HINT}`;
  const own = new Set(texts.flatMap(contentStems));
  const near = (stem) => [...own].some((one) => one === stem || (stem.length >= 4 && one.length >= 4 && (one.startsWith(stem) || stem.startsWith(one))));
  const stems = contentStems(plain);
  if (stems.length > 0 && !stems.some(near)) return `the label "${shown}" uses none of the words of its own plan: ${LABEL_HINT}`;
  if (stems.length === 0) return `the label "${shown}" holds no word of four letters or more from its own plan: ${LABEL_HINT}`;
  return null;
}

/** An option file's `label` and `note`, read from its text without running it; empty when the file has none. */
export function optionLabelOf(file) {
  let text = "";
  try {
    text = readFileSync(file, "utf8");
  } catch {
    return {};
  }
  const field = (name) => {
    const hit = new RegExp(`\\b${name}\\s*:\\s*(["'\`])((?:\\\\.|(?!\\1).)*)\\1`).exec(text);
    return hit ? hit[2].replace(/\\(.)/g, "$1") : undefined;
  };
  return { label: field("label"), note: field("note") };
}

/** A `plan` entry that carries any of the six parts: a requirement plan, checked whole. One with none is a bare `answers` line. */
export const hasPlan = (one) => Boolean(one) && typeof one === "object" && PLAN_PARTS.some((part) => one[part] !== undefined);

/** Every string a plan holds, its `answers` included, for its word count and its share of distinct words. */
function planStrings(one) {
  const out = [];
  const walk = (value) => {
    if (typeof value === "string") out.push(value);
    else if (Array.isArray(value)) value.forEach(walk);
    else if (value && typeof value === "object") Object.values(value).forEach(walk);
  };
  walk([one.answers, ...PLAN_PARTS.map((part) => one[part]), one.edges]);
  return out;
}

/**
 * The options of a question built in an earlier round: option files whose frames the generated exploration lists or the shots
 * manifest has pictures of. An option built before plans were required keeps its bare `answers` entry.
 */
export function builtOptions(canvasDir, slug, question, option = TODAY_OPTION, frames = builtFrames(canvasDir, slug)) {
  const ids = optionFiles(canvasDir, slug, question.id, option).map((file) => optionIdOf(file, option));
  return ids.filter((id) => [...frames].some((frame) => frame === `${question.id}-${id}` || frame.startsWith(`${question.id}-${id}-`)));
}

/** The frame ids an earlier round built: those the generated exploration lists, and those the shots manifest has pictures of. */
function builtFrames(canvasDir, slug) {
  const frames = new Set();
  try {
    const generated = JSON.parse(readFileSync(path.join(canvasDir, "generated", `explore-${slug}.json`), "utf8"));
    for (const group of generated.explorations ?? []) for (const screen of group.screens ?? []) if (typeof screen?.id === "string") frames.add(screen.id);
  } catch {
    /* Never built. */
  }
  try {
    const manifest = JSON.parse(readFileSync(path.join(canvasDir, "shots", slug, "manifest.json"), "utf8"));
    for (const shot of manifest.shots ?? []) if (typeof shot?.screenId === "string") frames.add(shot.screenId);
  } catch {
    /* No pictures. */
  }
  return frames;
}

/** Whether any option of the map was photographed or declared by an earlier round. */
export function explorationBuilt(canvasDir, slug, map, option = TODAY_OPTION) {
  const frames = builtFrames(canvasDir, slug);
  return (map?.questions ?? []).some((question) => question && builtOptions(canvasDir, slug, question, option, frames).length > 0);
}

/**
 * Null while the go covers the map, else the one line that refuses a build (`goProblem` in explore-go.mjs). An
 * exploration photographed in an earlier round follows the reviewer's verdicts and comments, and needs no new go.
 */
export function goLine({ canvasDir, slug, map, option = TODAY_OPTION }) {
  return goProblem({ canvasDir, slug, map, built: explorationBuilt(canvasDir, slug, map, option), tool: toolCommand("explore-map.mjs") });
}

/**
 * Every reason the options' requirement plans cannot be built from, as lines naming the option and the part, and the notes to print.
 * `built` overrides how many options of each question were built before (`{ <question id>: n }`), for a next round whose files are
 * about to move. Returns `{ problems, notes }`.
 */
export function planProblems(map, { root, canvasDir, slug, option = TODAY_OPTION, built, directionIds } = {}) {
  const problems = [];
  const directionList = canvasDir && slug && existsSync(directionsFile(canvasDir, slug)) ? (readDirections(canvasDir, slug).directions ?? []) : [];
  /* The plan entries written from the directions file: their own words are held to the lower floor. */
  const fromDirections = new Set(directionIds ?? directionList.map((one) => one?.id).filter((id) => typeof id === "string"));
  const directionOf = new Map(directionList.filter((one) => one && typeof one.id === "string").map((one) => [one.id, one]));
  /* Each direction's label is judged once, against every page it plans; an option file's own label beside its page's plan. */
  const labelsSaid = new Set();
  const unchecked = [];
  let frames = null;
  /* What a direction is, when the person said it (the map's `kind`, direction-kind.mjs): each plan's look says the same case. */
  const kind = root && typeof map?.kind === "string" ? directionKind({ map, root }).kind : null;
  let own = null;
  for (const question of Array.isArray(map?.questions) ? map.questions : []) {
    if (!question || !Array.isArray(question.plan)) continue;
    const filePaths = canvasDir ? optionFiles(canvasDir, slug, question.id, option) : [];
    const files = filePaths.map((file) => optionIdOf(file, option));
    const label = (n) => `${question.id}, option ${n + 1}${files[n] ? ` (${files[n]})` : ""}`;
    const stateIds = (question.states ?? []).map((state) => state?.id).filter(Boolean);
    const shared = new Set((question.references ?? []).filter((one) => typeof one === "string"));
    /* An option built before plans were required keeps its bare line: as many bare lines as options already built pass. */
    let builtCount;
    const earlier = () => (builtCount ??= built?.[question.id] ?? (canvasDir ? builtOptions(canvasDir, slug, question, option, (frames ??= builtFrames(canvasDir, slug))).length : 0));
    let bare = 0;
    for (const [n, one] of question.plan.entries()) {
      const say = (line) => problems.push(`${label(n)}: ${line}`);
      if (!hasPlan(one)) {
        bare += 1;
        if (bare <= earlier()) continue;
        say(`no requirement plan yet: write its six parts, ${PLAN_PARTS.map((part) => `"${part}"`).join(", ")} (references/declaration.md, "The question map")`);
        continue;
      }
      const missingParts = PLAN_PARTS.filter((part) => one[part] === undefined || one[part] === null || (typeof one[part] === "string" && !one[part].trim()));
      if (missingParts.length) say(`its plan misses ${missingParts.map((part) => PART_NAMES[part]).join(", ")}`);
      /* Its name on the canvas says what it does in the plan's own plain words: the direction's label, a label the plan entry
         carries, and the option file's label, each judged once. */
      {
        const id = typeof one.option === "string" ? one.option : files[n];
        const direction = id ? directionOf.get(id) : null;
        const partWords = (screen) => (Array.isArray(screen) ? screen.flatMap((part) => [part?.part, part?.does]) : []);
        const directionTexts = direction
          ? [direction.note, direction.differs, ...Object.values(direction.pages && typeof direction.pages === "object" ? direction.pages : {}).flatMap((page) => [page?.answers, ...partWords(page?.screen)])]
          : [];
        const planTexts = [one.note, one.differs, one.answers, ...partWords(one.screen), ...directionTexts].filter((text) => typeof text === "string");
        const fromFile = filePaths[files.indexOf(id)] ? optionLabelOf(filePaths[files.indexOf(id)]) : {};
        for (const shown of [direction?.label, one.label, fromFile.label]) {
          if (typeof shown !== "string" || !shown.trim()) continue;
          const key = `${id ?? `${question.id}/${n}`}\n${shown.trim()}`;
          if (labelsSaid.has(key)) continue;
          labelsSaid.add(key);
          const why = labelProblem(shown, [...planTexts, ...(shown === fromFile.label && fromFile.note ? [fromFile.note] : [])]);
          if (why) say(why);
        }
      }
      /* What it is and how it differs. */
      if (one.differs !== undefined && !missingParts.includes("differs")) {
        if (typeof one.differs !== "string") say(`"differs" is plain words: what this option is and how it differs from the other options`);
        else if (wordsOf(one.differs).length < PLAN_FLOOR.differs)
          say(`"differs" is ${wordsOf(one.differs).length} words: say what this option does that the other options do not, in at least ${PLAN_FLOOR.differs} words`);
      }
      /* The screen, top to bottom. */
      if (one.screen !== undefined && !missingParts.includes("screen")) {
        const parts = Array.isArray(one.screen) ? one.screen : [];
        if (!Array.isArray(one.screen) || parts.length < PLAN_FLOOR.parts)
          say(`"screen" lists ${parts.length} part(s): list the screen from top to bottom, at least ${PLAN_FLOOR.parts} parts, each { "part": "<its name>", "does": "<what it shows and what each control does>" }`);
        const names = new Set();
        const does = new Set();
        for (const [k, part] of parts.entries()) {
          if (typeof part?.part !== "string" || !part.part.trim() || typeof part?.does !== "string") {
            say(`"screen" part ${k + 1} is { "part": "<its name>", "does": "<what it shows and what each control does>" }`);
            continue;
          }
          if (wordsOf(part.does).length < PLAN_FLOOR.does) say(`"screen" part "${part.part}" says ${wordsOf(part.does).length} words: say what it shows and what each of its controls does, in at least ${PLAN_FLOOR.does} words`);
          if (names.has(squeezed(part.part))) say(`"screen" names the part "${part.part}" twice`);
          if (does.has(squeezed(part.does))) say(`"screen" part "${part.part}" repeats another part's words`);
          names.add(squeezed(part.part));
          does.add(squeezed(part.does));
        }
      }
      /* Every state the question lists, as this option shows it, and the edge cases. */
      if (one.states !== undefined && !missingParts.includes("states")) {
        if (!one.states || typeof one.states !== "object" || Array.isArray(one.states))
          say(`"states" is { "<state id>": "<how this option shows it>" } for every state of the question (${stateIds.join(", ")})`);
        else {
          for (const id of stateIds) {
            const text = one.states[id];
            if (typeof text !== "string" || !text.trim()) say(`"states" does not say how this option shows the state "${id}"`);
            else if (wordsOf(text).length < PLAN_FLOOR.state) say(`"states" says ${wordsOf(text).length} words for "${id}": say what this option shows in that state, in at least ${PLAN_FLOOR.state} words`);
          }
          for (const id of Object.keys(one.states)) if (!stateIds.includes(id)) say(`"states" names "${id}", which is no state of the question (${stateIds.join(", ")}): add it to the question's states, or put the case in "edges"`);
        }
      }
      if (one.edges !== undefined) {
        if (!Array.isArray(one.edges) || !one.edges.every((edge) => typeof edge === "string" && wordsOf(edge).length >= PLAN_FLOOR.edge))
          say(`"edges" lists the edge cases this option covers, each in at least ${PLAN_FLOOR.edge} words`);
      }
      /* The product's own parts it builds from. */
      if (one.reuse !== undefined && !missingParts.includes("reuse")) {
        if (!Array.isArray(one.reuse) || one.reuse.length === 0) say(`"reuse" lists the product's parts this option builds from, each { "what", "file" }, at least one`);
        else
          for (const part of one.reuse) {
            const file = typeof part?.file === "string" ? part.file.replace(/:\d+$/, "") : "";
            if (typeof part?.what !== "string" || !part.what.trim() || !file) say(`every "reuse" entry names "what" and "file"`);
            else if (/^(?:design-canvas|node_modules)(?:\/|$)/.test(path.normalize(file)) || file.startsWith(".."))
              say(`reuse "${part.what}" names ${part.file}: a reused part is the product's own, never the canvas's or a package folder`);
            else if (root && !existsSync(path.join(root, file))) say(`reuse "${part.what}" names ${part.file}, which does not exist in the project`);
          }
      }
      /* The references it follows, and exactly what is taken from each. */
      if (one.references !== undefined && !missingParts.includes("references")) {
        if (Array.isArray(one.references)) {
          if (one.references.length === 0) say(noneRefusal(toolCommand("explore-map.mjs"), slug ?? "<slug>"));
          for (const ref of one.references) {
            const name = typeof ref?.ref === "string" ? ref.ref.trim() : "";
            if (!name) {
              say(`every "references" entry is { "ref": "<its file in design-canvas/evidence/${slug}/, or one of the question's references>", "of": "<which screen of which product>", "takes": "<what exactly is taken>" }`);
              continue;
            }
            const kept = shared.has(name) || (!name.includes("..") && canvasDir && existsSync(path.join(canvasDir, "evidence", slug, name)));
            if (!kept) say(`reference "${name}" is not kept: save it in design-canvas/evidence/${slug}/, or list what the reviewer gave in the question's "references"`);
            if (wordsOf(ref.of).length < PLAN_FLOOR.of) say(`reference "${name}": "of" names which screen of which product it is`);
            if (wordsOf(ref.takes).length < PLAN_FLOOR.takes) say(`reference "${name}": "takes" says exactly what this option takes from it (layout, structure, feel), in at least ${PLAN_FLOOR.takes} words`);
          }
        } else say(noneRefusal(toolCommand("explore-map.mjs"), slug ?? "<slug>"));
      }
      /* The look, named: a font, an icon source and an illustration source, the product's own or a real library's. */
      if (one.look !== undefined && !missingParts.includes("look")) {
        const look = one.look && typeof one.look === "object" && !Array.isArray(one.look) ? one.look : null;
        if (!look) say(`"look" is { "case": "new look" or "product look", "font", "icons", "illustrations", "color" }`);
        else {
          if (!LOOK_CASES.includes(look.case))
            say(`"look" says which case it is: "case": "new look" (a reference's color world and mood, adapted to the product) or "product look" (a layout inside the product's own look and colors)`);
          else if (kind === "new design" && look.case !== "new look")
            say(`"look" is a product look, but each direction of this exploration is a completely new design: give it a new look of its own, after its reference ("case": "new look")`);
          else if (kind === "restructure" && look.case !== "product look")
            say(`"look" is a new look, but each direction of this exploration is a new structure inside the product's own look ("case": "product look")`);
          if (!namesSomething(look.font)) say(`"look" names no font: name it as its library does ("Inter", "SF Pro", the product's own by its name)`);
          /* The product's own icons may have no name of their own: the file that holds them, or a "sources" entry for the icon set
             with the page it was found on, names them. */
          if (!namesSomething(look.icons) && !(productOwned(look.icons, map.title) && (namesProjectFile(look.icons, root) || listsIconSource(look)))) say(`"look" names no icon source: name the product's icon set or a real library ("Phosphor Fill", "Material Symbols")`);
          const pictures = String(look.illustrations ?? "");
          if (/^\s*none\b/i.test(pictures) ? wordsOf(pictures).length < 4 : !namesSomething(pictures) && !productOwned(pictures, map.title))
            say(`"look" names no illustration source: name it ("thiings.co 3D objects", the product's own photos), or say "none" and why`);
          if (look.case === "new look" && wordsOf(look.color).length < PLAN_FLOOR.color)
            say(`"look" is a new look, so "color" says which reference's color world and mood it takes, adapted to the product`);
          for (const key of ["font", "icons", "illustrations", "color"])
            if (typeof look[key] === "string" && namesOwnDrawing(look[key], map.title))
              say(`"look" ${key} names emoji or a drawing of the agent's own: take it from the product or a real library`);
        }
      }
      /* The plan as a whole: long enough to build from, and not one phrase repeated. */
      const words = planStrings(one).flatMap(wordsOf);
      const least = fromDirections.has(one.option) ? DIRECTIONS_FLOOR.words : PLAN_FLOOR.words;
      if (words.length < least) say(`the plan is ${words.length} words, too thin to build from: a plan of at least ${least} words describes every part, state and source`);
      else if (new Set(words.map((word) => word.toLowerCase())).size / words.length < PLAN_FLOOR.variety) say(`the plan repeats the same words: write what this option really does`);
      if (planStrings(one).some((text) => FILLER.test(text) || /\blorem\b|\bipsum\b/i.test(text))) say(`the plan holds placeholder words (lorem, TBD, TODO): write the real requirement`);
    }
    /* Two plans the same are one option twice: a variation of one option may share its screen, never its difference. */
    const seen = new Map();
    const screens = new Map();
    const leans = [];
    for (const [n, one] of question.plan.entries()) {
      if (!hasPlan(one)) continue;
      const differs = squeezed(one.differs);
      const near = differs ? [...seen].find(([text]) => text === differs || overlap(text, differs) >= SAME_WORDS) : null;
      if (near)
        problems.push(
          near[0] === differs
            ? `${label(n)}: "differs" is word for word option ${near[1] + 1}'s: say what this option does that the others do not`
            : `${label(n)}: "differs" says what option ${near[1] + 1}'s says: say what this option does that the others do not`,
        );
      else if (differs) seen.set(differs, n);
      /* What each direction leans on: no two take the same thing from the same reference. */
      for (const ref of Array.isArray(one.references) ? one.references : []) {
        const name = typeof ref?.ref === "string" ? ref.ref.trim().toLowerCase() : "";
        if (!name) continue;
        const twin = leans.find((other) => other.n !== n && other.name === name && overlap(other.takes, ref.takes) >= SAME_TAKE);
        if (twin) problems.push(`${label(n)}: takes the same thing from ${ref.ref} as option ${twin.n + 1} does: each direction leans on its reference for something of its own`);
        leans.push({ n, name, takes: ref.takes });
      }
      const screen = JSON.stringify((Array.isArray(one.screen) ? one.screen : []).map((part) => squeezed(part?.does)));
      if (!question.variationsOf && Array.isArray(one.screen) && one.screen.length && screens.has(screen))
        problems.push(`${label(n)}: "screen" is word for word option ${screens.get(screen) + 1}'s: options of one section are different designs`);
      else screens.set(screen, n);
    }
    if (bare > 0 && earlier() > 0) unchecked.push(question.id);
  }
  if (directionList.length) problems.push(...directionPatternProblems(map, directionList, { canvasDir, slug }));
  const notes = unchecked.length
    ? [`${unchecked.join(", ")}: the options already built there were planned before requirement plans were required, so their plans are not checked; any new option there needs a full plan.`]
    : [];
  if (directionList.length) notes.push(...referenceKindProblems(map, directionList, { canvasDir, slug }).notes);
  return { problems, notes };
}

/* ------------------------------------------------------------------ each direction's own pattern, from its app's screens */

/*
 * A direction follows one product (`app`) and is built around what is most distinctive in that product's screens. Each page in
 * scope says what kind of page it is (`pageKind` on the map's question), each reference which kind of screen it shows (`kind`),
 * and each direction keeps at least REFERENCE_FLOOR screens of its product for every page, of the same kind as that page. Per
 * page, `pattern` names the product's structure the direction takes, part by part, and the reference screens it is taken from.
 * Two directions whose patterns say the same in SAME_STRUCTURE_PARTS parts or more are one structure twice; colors, type and
 * icons are never compared here.
 *
 * A screen of the same kind can still do another job (a home's confirmation sheet, a waitlist, an onboarding step), and a design
 * built after it drifts from the page it redesigns. So each page says its `job` in one line, each reference which job of that
 * page it shows (`job`, sharing a word with the page's), and a reference whose job line or name says another job does not count.
 * A page whose product has fewer such screens says so in `fewer` (what was searched, what was found), and keeps at least one.
 * A direction whose references are carried by pictures (illustrations, 3D objects, textures, as their words or notes say) names
 * the picture source its look draws them with.
 */

/** The kinds of page a reference and a redesigned page are sorted into: a reference shows the same kind as the page it serves. */
export const PAGE_KINDS = { list: "a home or a list", detail: "a detail or an editor", input: "an input (an amount, a form, a choice)" };
/** The fewest reference screens a direction keeps for each page in scope. */
export const REFERENCE_FLOOR = 3;
/** The structural parts of a page's pattern, as `pattern` writes them, and how each is named in a refusal. */
export const PATTERN_PARTS = ["navigation", "leads", "grouping", "actions"];
const PATTERN_NAMES = {
  navigation: "how a person moves between pages (tab bar, top tabs, sidebar, a stack of pushed screens)",
  leads: "what leads the screen and the order of what follows",
  grouping: "how the content is grouped and read (rows, cards, a grid, sections)",
  actions: "where the main actions sit and how they are reached",
};
/** Words a page's job and a reference's job line need at least, and a page's `fewer` line. */
export const JOB_WORDS = 4;
export const FEWER_WORDS = 8;
/**
 * Jobs a screen does that are not the page's own, unless the page's job names them too: what a reference showing one of them
 * lends is another page's structure.
 */
export const OTHER_JOBS = [
  { name: "a confirmation", test: /\bconfirm(?:s|ed|ation)?\b|\bsuccess(?:ful)?\b|\ball done\b|\bdone (?:screen|sheet|state|message|page)\b|\bthank you\b|\bcompleted? (?:screen|sheet|state|message)\b/i },
  { name: "onboarding", test: /\bonboarding\b|\bwelcome\b|\btutorial\b|\bwalk-?through\b|\bsign[- ]?(?:up|in)\b|\blog[- ]?in\b|\bget(?:ting)? started\b/i },
  { name: "a waitlist or referral", test: /\bwait[- ]?list\b|\breferral\b|\binvite (?:friends|contacts)\b/i },
  { name: "a verification", test: /\bverif(?:y|ication)\b|\bone[- ]time code\b|\bpasscode\b|\bpermission\b/i },
  { name: "a promotion", test: /\bpaywall\b|\bupsell\b|\bpromo(?:tion|tional)?\b/i },
  {
    name: "a sheet that hides the page",
    test: (text) =>
      /\b(?:sheet|modal|dialog|pop-?up|overlay)\b/i.test(text) && /\b(?:cover(?:s|ing)?|hid(?:e|es|den|ing)|full[- ]screen|over the (?:whole )?(?:page|screen))\b/i.test(text),
  },
];
/**
 * The app's home, as a reference's job line (or its name) says it: the main page of the product is designed after the reference
 * app's home, its first screen after sign-in, never after another of its lists.
 */
const NAMES_HOME = /\bhome(?:\s?(?:screen|page|tab))?\b|\bfirst screen after (?:sign|log)[- ]?in\b|\bopens on\b/i;
export const namesHome = (ref) => NAMES_HOME.test(`${typeof ref?.job === "string" ? ref.job : ""} ${typeof ref?.of === "string" ? ref.of : ""}`);

/** Two word stems for one word: the same, or the same first five letters ("category", "categories"). */
const sameStem = (a, b) => a === b || (a.length >= 5 && b.length >= 5 && a.slice(0, 5) === b.slice(0, 5));
const doesJob = (one, text) => (typeof one.test === "function" ? one.test(text) : one.test.test(text));

/** Words each part of a pattern needs at least. */
export const PATTERN_WORDS = 5;
/** Two parts that share this much say the same; two patterns the same in this many parts are one structure. */
export const SAME_PATTERN_PART = 0.5;
export const SAME_STRUCTURE_PARTS = 2;

const pagesOfRef = (ref) => [...(typeof ref?.page === "string" ? [ref.page] : []), ...(Array.isArray(ref?.pages) ? ref.pages : [])];
const refName = (ref) => (typeof ref?.ref === "string" ? ref.ref.trim() : "");
const sameText = (a, b) => (squeezed(a) !== "" && squeezed(a) === squeezed(b)) || overlap(a, b) >= SAME_PATTERN_PART;

/** Every reason the directions do not each follow their own product's structure, with enough reference screens per page. */
export function directionPatternProblems(map, directions, { canvasDir, slug } = {}) {
  const problems = [];
  const questions = (Array.isArray(map?.questions) ? map.questions : []).filter((one) => one && typeof one.id === "string");
  const kinds = Object.keys(PAGE_KINDS);
  const kindText = kinds.map((kind) => `"${kind}" (${PAGE_KINDS[kind]})`).join(", ");
  const valid = (Array.isArray(directions) ? directions : []).filter(
    (one) => one && typeof one === "object" && typeof one.id === "string" && one.pages && typeof one.pages === "object" && !Array.isArray(one.pages),
  );
  const planned = questions.filter((question) => valid.some((one) => Object.hasOwn(one.pages, question.id)));
  /* Each reference shows the page's content and names what it lends; a secondary one never counts toward a page's screens. */
  const kindRefs = referenceKindProblems(map, valid, { canvasDir, slug });
  problems.push(...kindRefs.problems);
  const kindOf = new Map();
  for (const question of planned) {
    if (kinds.includes(question.pageKind)) kindOf.set(question.id, question.pageKind);
    else problems.push(`page ${question.id}: "pageKind" says which kind of page it is, ${kindText}: each direction's references for it are screens of that kind`);
    if (wordsOf(question.job).length < JOB_WORDS)
      problems.push(
        `page ${question.id}: "job" says in one line what a person comes to this page to do or see (for a home: "the overview, what is left and a list of categories"), in at least ${JOB_WORDS} words: each reference for it shows that job`,
      );
  }
  const jobOf = new Map(planned.map((question) => [question.id, typeof question.job === "string" ? question.job : ""]));
  /* The app's opening page: its references are the reference app's home. Any other page, a step inside a flow among them, is
     designed after the reference app's screen of the same role. */
  const mainPage = homePageOf(questions)?.id ?? null;
  /* Why a reference does not do a page's job, or "" when it does. */
  const offJob = (ref, page) => {
    const job = typeof ref.job === "string" ? ref.job : "";
    if (wordsOf(job).length < JOB_WORDS) return `says no "job": which job of ${page} it shows, in one line ("${jobOf.get(page) || "the page's job"}")`;
    const pageJob = jobOf.get(page) ?? "";
    const other = OTHER_JOBS.find((one) => doesJob(one, `${job} ${ref.of ?? ""}`) && !doesJob(one, pageJob));
    if (other) return `does another job, ${other.name} ("${job}"), and ${page}'s job is "${pageJob}"`;
    const own = contentStems(pageJob);
    if (own.length && !contentStems(job).some((stem) => own.some((mine) => sameStem(stem, mine)))) return `says its job is "${job}", which names nothing of ${page}'s job ("${pageJob}")`;
    return "";
  };
  const patterns = new Map();
  for (const one of valid) {
    const who = `direction ${one.id}`;
    const app = typeof one.app === "string" ? one.app.trim() : "";
    if (!app) problems.push(`${who}: "app" names the one product whose screens this direction follows ("Cash App"): a direction is built around that product's own pattern`);
    const refs = (Array.isArray(one.references) ? one.references : []).filter((ref) => ref && typeof ref === "object" && refName(ref));
    for (const ref of refs) {
      if (!kinds.includes(ref.kind)) problems.push(`${who}: reference "${refName(ref)}" says no "kind": which kind of screen it shows, ${kindText}`);
      if (app && !kindRefs.secondary(ref) && !String(ref.of ?? "").toLowerCase().includes(app.toLowerCase()))
        problems.push(`${who}: reference "${refName(ref)}" is "${ref.of ?? ""}", no screen of ${app}: a direction follows its own product's screens, named in "of"`);
    }
    /* References carried by pictures: the look names the source the build draws them with, found and checked like a pack. */
    const carried = pictureUse({ canvasDir, slug, references: refs });
    if (carried.length) {
      const look = one.look && typeof one.look === "object" ? one.look : {};
      const source = typeof look.illustrations === "string" ? look.illustrations.trim() : "";
      const said = carried.map((use) => `${use.ref}: ${use.words.join(", ")}`).join("; ");
      const owned = productOwned(source, map?.title);
      const sources = Array.isArray(look.sources) ? look.sources : [];
      const named = sources.some((entry) => typeof entry?.what === "string" && entry.what.trim() && overlap(entry.what, source) > 0 && typeof entry?.found === "string" && entry.found.trim());
      if (!source || /^\s*none\b/i.test(source) || (!namesSomething(source) && !owned))
        problems.push(
          `${who}: its references are carried by pictures (${said}), and its look names no picture source ("illustrations": "${source}"): name the one it draws them with, ` +
            `a pack checked with assets-check.mjs (--thiings <slug>,<slug> for Thiings 3D objects, --pictures <package>@<version>:<name>) or the product's own images, so the built screens carry pictures as the references do`,
        );
      else if (!owned && !named)
        problems.push(`${who}: its picture source "${source}" has no entry in the look's "sources" ({ "what": "<its name>", "found": "<the page it was found on>" }): a source is found and checked before the plan, never named from memory`);
    }
    for (const question of planned) {
      if (!Object.hasOwn(one.pages, question.id)) continue;
      const where = `${who}, page ${question.id}`;
      const kind = kindOf.get(question.id);
      const usable = refs.filter((ref) => pagesOfRef(ref).length === 0 || pagesOfRef(ref).includes(question.id));
      if (kind) {
        for (const ref of usable)
          if (pagesOfRef(ref).includes(question.id) && kinds.includes(ref.kind) && ref.kind !== kind)
            problems.push(`${where}: reference "${refName(ref)}" shows ${PAGE_KINDS[ref.kind]}, and ${question.id} is ${PAGE_KINDS[kind]}: a page's references show the same kind of page`);
        const ofKind = usable.filter((ref) => ref.kind === kind && !kindRefs.secondary(ref));
        for (const ref of ofKind) {
          const why = offJob(ref, question.id);
          if (why) problems.push(`${where}: reference "${refName(ref)}" ${why}: keep a screen of ${app || "its product"} that does this page's job instead`);
        }
        /* The main page takes the reference app's home, unless the library holds no home of that app (`noHome`, said like `fewer`). */
        const noHome = one.pages[question.id]?.noHome;
        const saidNoHome = typeof noHome === "string" && wordsOf(noHome).length >= FEWER_WORDS;
        if (noHome !== undefined && !saidNoHome)
          problems.push(`${where}: "noHome" says what was searched for ${app || "its product"}'s home and what was found instead, in at least ${FEWER_WORDS} words, only when the library holds no home of it`);
        const offRole = (ref) => question.id === mainPage && !saidNoHome && !namesHome(ref);
        for (const ref of ofKind.filter((ref) => !offJob(ref, question.id) && offRole(ref)))
          problems.push(
            `${where}: reference "${refName(ref)}" is not ${app || "its product"}'s home ("${typeof ref.job === "string" ? ref.job : ""}"), and ${question.id} is the product's main page: it is designed after ` +
              `${app || "the reference app"}'s home, its first screen after sign-in, with its job line naming it ("${app || "<product>"}'s home: ..."). Keep its home screens instead, ` +
              `or, when the library holds no home of ${app || "it"}, say so on this page in "noHome" (what was searched, what was found)`,
          );
        const fitting = [...new Set(ofKind.filter((ref) => !offJob(ref, question.id) && !offRole(ref) && kindRefs.counts(ref)).map(refName))];
        const fewer = one.pages[question.id]?.fewer;
        const saidFewer = typeof fewer === "string" && wordsOf(fewer).length >= FEWER_WORDS;
        if (fewer !== undefined && !saidFewer)
          problems.push(`${where}: "fewer" says what was searched and what was found, in at least ${FEWER_WORDS} words, when ${app || "its product"} has fewer screens that do this page's job`);
        const floor = saidFewer ? 1 : REFERENCE_FLOOR;
        if (fitting.length < floor)
          problems.push(
            `${where}: ${fitting.length} reference screen(s) of ${PAGE_KINDS[kind]} that do its job${fitting.length ? ` (${fitting.join(", ")})` : ""}; keep at least ${floor} of ${app || "its product"}'s, ` +
              `${floor - fitting.length} more, in references/${question.id}/ with "page": "${question.id}", "kind": "${kind}" and "job"` +
              (saidFewer
                ? ""
                : `. Open each candidate picture before keeping it; find more of ${app || "its product"}'s with a Mobbin search by the job ("${app || "<product>"} ${jobOf.get(question.id) || "<the page's job>"}"), or, when it has fewer, say so in "fewer" on this page (what was searched, what was found)`),
          );
      }
      const pattern = one.pages[question.id]?.pattern;
      if (!pattern || typeof pattern !== "object" || Array.isArray(pattern)) {
        problems.push(
          `${where}: no "pattern": name ${app || "its product"}'s own structure on this page, { ${PATTERN_PARTS.map((part) => `"${part}"`).join(", ")}, "from": [<its reference screens>] }, ` +
            `each part what that product does: ${PATTERN_PARTS.map((part) => `${part}, ${PATTERN_NAMES[part]}`).join("; ")}`,
        );
        continue;
      }
      let whole = true;
      for (const part of PATTERN_PARTS) {
        const count = wordsOf(pattern[part]).length;
        if (typeof pattern[part] !== "string" || count < PATTERN_WORDS) {
          whole = false;
          problems.push(`${where}: "pattern" ${part} says ${count} word(s): say ${PATTERN_NAMES[part]}, as ${app || "its product"} does it, in at least ${PATTERN_WORDS} words`);
        }
      }
      const from = (Array.isArray(pattern.from) ? pattern.from : [pattern.from]).filter((name) => typeof name === "string" && name.trim()).map((name) => name.trim());
      const names = new Set(usable.map(refName));
      if (from.length === 0) problems.push(`${where}: "pattern" names no reference screen it is taken from: "from": [<the "ref" of each>]`);
      for (const name of from) if (!names.has(name)) problems.push(`${where}: "pattern" is taken from "${name}", which is no reference this direction keeps for ${question.id}`);
      if (whole) {
        if (!patterns.has(question.id)) patterns.set(question.id, []);
        patterns.get(question.id).push({ id: one.id, pattern });
      }
    }
  }
  /* The same structure twice: compared part by part on each page, never on the look. */
  for (const [page, list] of patterns)
    for (const [k, one] of list.entries())
      for (const other of list.slice(0, k)) {
        const same = PATTERN_PARTS.filter((part) => sameText(one.pattern[part], other.pattern[part]));
        if (same.length >= SAME_STRUCTURE_PARTS)
          problems.push(
            `page ${page}: directions ${other.id} and ${one.id} have the same structure, the same ${same.join(" and ")}: each direction takes what is most distinctive ` +
              `in its own product's screens, so two directions differ in at least ${PATTERN_PARTS.length - SAME_STRUCTURE_PARTS + 1} of ${PATTERN_PARTS.join(", ")}`,
          );
      }
  return problems;
}

/** A direction's pattern on one page as `--plan` shows it: the product it follows, each structural part, and its reference screens. */
export function patternLines(direction, page) {
  const pattern = direction?.pages?.[page]?.pattern;
  if (!pattern || typeof pattern !== "object") return [];
  const lines = [`The structure it takes${typeof direction.app === "string" && direction.app.trim() ? ` from ${direction.app.trim()}` : ""}:`];
  for (const part of PATTERN_PARTS) if (typeof pattern[part] === "string") lines.push(`- ${part}: ${pattern[part]}`);
  const from = (Array.isArray(pattern.from) ? pattern.from : [pattern.from]).filter((name) => typeof name === "string" && name.trim());
  if (from.length) lines.push(`- taken from: ${from.join(", ")}`);
  return lines;
}

/** What the card adds on scope and structure: which pages an exploration covers, and how each direction follows its product. */
export function scopeCardText() {
  return [
    "Pages in scope, asked once:",
    "- When the reviewer asks for the most important pages (in any words), propose the list yourself in ONE question with the list in it:",
    "  every page of the main navigation that differs from the others, and every big part reused in many places. They confirm or edit",
    "  it once. An answer already given (a list of pages, or the choice left to you) is never asked again: plan from it.",
    "Each direction follows its own product:",
    `- Each question says "pageKind": ${Object.entries(PAGE_KINDS).map(([kind, text]) => `"${kind}" (${text})`).join(", ")}.`,
    `- Each direction names its "app"; each of its references names that app in "of" and says its "kind". Keep at least ${REFERENCE_FLOOR}`,
    "  of that app's screens per page, of the same kind as the page.",
    `- Each question says its "job" in one line ("the overview, what is left and a list of categories"), each reference in "job" which job of that page it shows; open every candidate picture first. A screen doing another job (a confirmation, a waitlist, onboarding, a sheet that hides the page) is refused and does not count; fewer than ${REFERENCE_FLOOR}: search the app again by the job, or say on the page in "fewer" what was searched and found. Each question also says its "content" (what the page shows and works on: "the photos and videos of one product"), each reference its product's "content" and "lends" ({ "what": control, layout, pattern or picture, "part": a part of the page's "screen", "control" }); only screens showing the page's content, their notes.md line naming it, count toward the ${REFERENCE_FLOOR}; one kept for a control's shape alone is "secondary": true and never counts.`,
    '- Each page after the same-role screen of the app: the main page after the app\'s home (its first screen after sign-in, its job line naming the home; "noHome" on the page only when the library holds none), a list after its list, a sheet after its sheet.',
    '- References carried by pictures (illustrations, 3D objects, textures, as their notes or "takes" say): the look\'s "illustrations" names a pack checked with assets-check.mjs (--thiings, --pictures) and listed in "sources", or the product\'s own images; never "none". Their signature visuals (illustrations, card art, photos, 3D objects) come into the build from that source: a build without them is not done.',
    `- Per page, "pattern": { ${PATTERN_PARTS.map((part) => `"${part}"`).join(", ")}, "from": [<reference refs>] }: the app's own structure on`,
    "  this page, taken from the screens named. Two directions the same in two parts or more are refused: colors and type do not count.",
    "- Build the structure first, then the look; the beside pictures are compared screen by screen, and the designer's own side-by-side look is never skipped.",
  ].join("\n");
}

/** The two or three lines an option's plan is shown in before the build: the idea, what it takes from which reference, how it differs. */
export function planShortLines(one) {
  const lines = [String(one.answers ?? "").trim()];
  const refs = Array.isArray(one.references) ? one.references.filter((ref) => ref && typeof ref === "object") : [];
  if (refs.length) lines.push(`From ${refs[0].of}: ${firstSentence(refs[0].takes)}${refs.length > 1 ? `; also ${refs.slice(1).map((ref) => ref.of).join(", ")}` : ""}`);
  if (typeof one.differs === "string" && one.differs.trim()) lines.push(`Differs: ${firstSentence(one.differs)}`);
  return lines;
}

/**
 * One option's whole plan as plain text, shown only when the reviewer asks for it (`--plan <question>/<n>`), with the reference
 * rule written into it. `n` is the option's place in the panel, from 0; `id` its file's name when it has one.
 */
export function planText(question, n, { id } = {}) {
  const one = question.plan?.[n];
  if (!one) return null;
  const lines = [`${question.surface}, option ${n + 1}${id ? ` (${id})` : ""}: ${one.answers ?? ""}`];
  if (!hasPlan(one)) return [...lines, "No requirement plan: this option was planned before plans were required."].join("\n");
  lines.push("", `How it differs: ${one.differs ?? ""}`, "", "The screen, top to bottom:");
  for (const part of Array.isArray(one.screen) ? one.screen : []) lines.push(`- ${part?.part}: ${part?.does}`);
  lines.push("", "States and edge cases:");
  const labelOf = new Map((question.states ?? []).map((state) => [state.id, state.label]));
  for (const [id, text] of Object.entries(one.states && typeof one.states === "object" ? one.states : {})) lines.push(`- ${labelOf.get(id) ?? id}: ${text}`);
  for (const edge of Array.isArray(one.edges) ? one.edges : []) lines.push(`- ${edge}`);
  lines.push("", "Reuses from the product:");
  for (const part of Array.isArray(one.reuse) ? one.reuse : []) lines.push(`- ${part?.what} (${part?.file})`);
  lines.push(
    "",
    question.literal === true
      ? "References (copied as they are, as the reviewer asked):"
      : "References (layout, structure and feel are taken; content, texts and data stay the product's own):",
  );
  if (Array.isArray(one.references)) for (const ref of one.references) lines.push(`- ${ref?.of} (${ref?.ref}): ${ref?.takes}`);
  const look = one.look ?? {};
  lines.push(
    "",
    look.case === "new look"
      ? "Look (a new look: the references' color world and mood, adapted to the product; never a brand's exact palette, logo or texts):"
      : "Look (inside the product's own look: its own colors):",
    `- Font: ${look.font ?? ""}`,
    `- Icons: ${look.icons ?? ""}`,
    `- Illustrations: ${look.illustrations ?? ""}`,
  );
  if (look.color) lines.push(`- Color: ${look.color}`);
  return lines.join("\n");
}

/** The record of which plan each built option was built from, so an option set aside keeps its plan for `--restore`. */
export const planRecordFile = (canvasDir, slug) => path.join(canvasDir, "rounds", `explore-${slug}.plans.json`);

/**
 * Keep each built option's plan entry by its option id, written by the round once its options pass: `--next-round` takes a dropped
 * option's plan from here when the map's plan was already rewritten for the next round. `files` is `{ <question id>: [option ids] }`
 * in number order, matched to the plan entries by place.
 */
export function recordPlans({ canvasDir, slug, map, files }) {
  let record = {};
  try {
    record = JSON.parse(readFileSync(planRecordFile(canvasDir, slug), "utf8")) ?? {};
  } catch {
    /* None yet. */
  }
  for (const question of map.questions ?? []) {
    const ids = files[question.id] ?? [];
    if (!Array.isArray(question.plan) || ids.length === 0) continue;
    record[question.id] = { ...(record[question.id] ?? {}) };
    ids.forEach((id, at) => {
      if (question.plan[at]) record[question.id][id] = question.plan[at];
    });
  }
  mkdirSync(path.dirname(planRecordFile(canvasDir, slug)), { recursive: true });
  writeFileSync(planRecordFile(canvasDir, slug), `${JSON.stringify(record, null, 2)}\n`);
}

/**
 * What an exploration round took, kept for `measuredLine`: when, how many frames, how long, each phase, and the server it ran
 * against (`mode`, from `checkDevServer` in dev-server.mjs: "dev", "production", "simulator" or "unknown").
 */
export function recordRoundTime(canvasDir, slug, { frames, seconds, phases = {}, mode }) {
  mkdirSync(path.join(canvasDir, "rounds"), { recursive: true });
  writeFileSync(path.join(canvasDir, "rounds", `explore-${slug}.timing.json`), `${JSON.stringify({ at: new Date().toISOString(), frames, seconds, phases, mode }, null, 2)}\n`);
}

/** The server modes (`checkDevServer` in dev-server.mjs) whose measured time is the time to expect of a round. */
const QUOTABLE_MODES = ["dev", "simulator"];

/**
 * What a round takes, measured, never guessed: the last round of this canvas (`rounds/explore-<slug>.timing.json`, written by
 * explore-round.mjs), else the last round of any exploration in the project, else a plain "not measured here yet". Only a round
 * measured on the dev server (or in the simulator) is quoted (`QUOTABLE_MODES`): a production build rebuilds the app for every
 * edited option, and a record that names no server may have been one.
 */
export function measuredLine(canvasDir, slug) {
  const dir = path.join(canvasDir, "rounds");
  const read = (file) => {
    try {
      return JSON.parse(readFileSync(path.join(dir, file), "utf8"));
    } catch {
      return null;
    }
  };
  let names = [];
  try {
    names = readdirSync(dir).filter((name) => /^explore-.+\.timing\.json$/.test(name));
  } catch {
    /* No rounds yet. */
  }
  const own = `explore-${slug}.timing.json`;
  /* This canvas's round first, then every other, newest first. */
  const records = names
    .map((name) => ({ from: name.replace(/^explore-|\.timing\.json$/g, ""), own: name === own, record: read(name) }))
    .filter((one) => one.record?.at)
    .sort((a, b) => (a.own !== b.own ? (a.own ? -1 : 1) : a.record.at < b.record.at ? 1 : -1));
  const when = (record) => `${new Date(record.at).toISOString().slice(0, 16).replace("T", " ")} UTC`;
  const quoted = records.find((one) => QUOTABLE_MODES.includes(one.record.mode));
  if (quoted) {
    const { from, record } = quoted;
    const against = record.mode === "simulator" ? "in the simulator" : "against the dev server";
    return `Measured here: the last round of ${from} built ${record.frames} frame(s) in ${Math.round(record.seconds)}s ${against} (${when(record)}). Quote that, never a guess.`;
  }
  if (!records[0]) return "No exploration round has been measured in this project yet, so no time is quoted: the round prints its own.";
  const { from, record } = records[0];
  const against = record.mode === "production" ? "against a production build, which rebuilds the app for every edited option" : "against a server it did not record, which may have been a production build";
  return `Not a time to quote: the last round of ${from} built ${record.frames} frame(s) in ${Math.round(record.seconds)}s ${against} (${when(record)}), so it says nothing of a round on the dev server. No time is quoted: the round prints its own.`;
}

/** Which question of a map owns a frame: the longest question id the frame id is, or starts with followed by a dash. */
const ownerOf = (ids, frame) => [...ids].sort((a, b) => b.length - a.length).find((id) => frame === id || String(frame).startsWith(`${id}-`)) ?? null;

/** The file `removeQuestion` leaves in a removed question's emptied folder: when, and the ids of the notes it listed. */
export const REMOVED_MARK = ".removed";

/**
 * What left the canvas on the reviewer's word, with its notes: questions removed with `--remove` and frames removed with
 * `--remove-frame` (`removedFrames`). A test on a frame id and, when given, a comment id, or null when nothing was removed either
 * way. The capture, the preflight, the oracle and the drain all read this one test, so a note leaves for all of them or none.
 */
export function removedQuestions(canvasDir, slug) {
  const tests = [questionsRemoved(canvasDir, slug), removedFrames(canvasDir, slug)].filter(Boolean);
  return tests.length === 0 ? null : (frame, id) => tests.some((one) => one(frame, id));
}

/**
 * Questions removed with `--remove`. Only a question folder holding the mark `removeQuestion` leaves (`REMOVED_MARK`) counts: that
 * run listed each note for the reviewer, so those notes, and only those, leave with the question. A question dropped from the map
 * any other way keeps its notes, which hold the capture like the notes of any frame that is gone. A test on a frame id and,
 * when given, a comment id (the longest question id the frame starts with decides whose frame it is), or null when the map is
 * missing or no question was removed.
 */
function questionsRemoved(canvasDir, slug) {
  const read = readMap(canvasDir, slug);
  if (read.error) return null;
  const live = (read.map.questions ?? []).map((question) => question?.id).filter((id) => typeof id === "string");
  const dir = path.dirname(read.file);
  let folders = [];
  try {
    folders = readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && ID.test(entry.name) && !live.includes(entry.name))
      .map((entry) => entry.name);
  } catch {
    return null;
  }
  const listed = new Map();
  for (const name of folders) {
    try {
      const mark = JSON.parse(readFileSync(path.join(dir, name, REMOVED_MARK), "utf8"));
      if (Array.isArray(mark?.notes)) listed.set(name, new Set(mark.notes));
    } catch {
      /* No mark: not removed with --remove. */
    }
  }
  if (listed.size === 0) return null;
  const owners = [...live, ...folders];
  return (frame, id) => {
    const notes = listed.get(ownerOf(owners, frame));
    return Boolean(notes) && (id === undefined || notes.has(id));
  };
}

/** The record `removeFrames` writes: `{ frames: { "<frame id>": { at, notes: [comment ids] } } }`, one file per canvas. */
export const removedFramesFile = (canvasDir, slug) => path.join(canvasDir, "rounds", `removed-frames-${slug}.json`);

function readRemovedFrames(canvasDir, slug) {
  try {
    const record = JSON.parse(readFileSync(removedFramesFile(canvasDir, slug), "utf8"));
    return record?.frames && typeof record.frames === "object" ? record.frames : {};
  } catch {
    return {};
  }
}

/**
 * Frames removed with `--remove-frame`. Only the notes that run listed leave with a frame: a frame dropped from the declaration
 * any other way, or a note written on it after the run, holds the capture like the notes of any frame that is gone. A test on a
 * frame id and, when given, a comment id, or null when no frame was removed.
 */
export function removedFrames(canvasDir, slug) {
  const listed = new Map(
    Object.entries(readRemovedFrames(canvasDir, slug))
      .filter(([, one]) => Array.isArray(one?.notes))
      .map(([frame, one]) => [frame, new Set(one.notes)]),
  );
  if (listed.size === 0) return null;
  return (frame, id) => listed.has(frame) && (id === undefined || listed.get(frame).has(id));
}

/**
 * Is this question built inside the real screen? A question about a screen that exists (`today`) is: its options are drawn in that
 * screen, at its `slot`, with its real data around them, unless the map gives it a page of its own (`standalone: true`, set when the
 * reviewer asks for one). A new surface (`today: null`) has no screen to be built in.
 */
export function mustBeInScreen(question) {
  return Boolean(question?.today) && question.standalone !== true;
}

/**
 * The option files of one question, in number order, directly in its folder: those the option record's `pattern` matches
 * (`adapter.option`), today's `<n>-<name>.tsx` by default.
 */
export function optionFiles(canvasDir, slug, questionId, option = TODAY_OPTION) {
  const dir = path.join(canvasDir, "project", "explore", slug, questionId);
  if (!existsSync(dir)) return [];
  const pattern = option.pattern ?? TODAY_OPTION.pattern;
  return readdirSync(dir)
    .filter((name) => pattern.test(name))
    .sort((a, b) => Number(optionNumber(a)) - Number(optionNumber(b)) || (a < b ? -1 : 1))
    .map((name) => path.join(dir, name));
}

/**
 * The registry the option pages render from (`generated/explore.tsx`): every option file of every map in the project, so two
 * exploration canvases live side by side. Written by the round and by the hook after any edit or shell command, so a moved,
 * renamed or removed option never leaves an import of a file that is gone (the dev server fails to compile every option page then).
 * Written only when it changes. Returns true when it wrote.
 */
/**
 * Retire a decided exploration: its folder (options, map, shared files) and its generated panels go aside under
 * design-canvas/rounds/retired-explore-<slug>-<date>/, and the option registry is written without them, its code renamed so no
 * build reads it. On a canvas written by hand that held the exploration beside its own
 * screens, the lines that joined it leave and the canvas stays as it was. Otherwise the canvas's pictures and comments stay, and
 * its file (which reads the generated panels) goes aside and out of flows.ts, so snap.mjs declares the canvas of the real screens
 * under the same name (`redeclare`), unless `removeCanvas` (the decided design lives on another canvas) sets the canvas aside
 * too, with its pictures and comments.
 */
export function retireExploration({ canvasDir, slug, removeCanvas = false, now = new Date(), option = TODAY_OPTION }) {
  const folder = path.join(canvasDir, "project", "explore", slug);
  const generated = path.join(canvasDir, "generated", `explore-${slug}.json`);
  if (!existsSync(folder) && !existsSync(generated)) return { error: `no exploration named ${slug} (design-canvas/project/explore/${slug}/)` };
  if (removeCanvas && notesWaiting(canvasDir, slug).length) return { error: waitingRefusal(slug, notesWaiting(canvasDir, slug)) };
  /* A note on a frame the retire takes away would have no frame left to be approved on, and every capture after would refuse it:
     the exploration stays until the reviewer has approved each one. A worked note whose fix is shown on one of the canvas's own
     screens is handed over instead: the next capture moves it to that frame, where the reviewer approves it. A canvas set aside
     with the exploration keeps none of its screens, so nothing is handed over then. */
  const notes = explorationNotes(canvasDir, slug);
  const handedOver = removeCanvas ? [] : notes.filter((one) => one.movesTo);
  const held = notes.filter((one) => !handedOver.includes(one));
  if (held.length) return { error: `the reviewer's notes on the exploration's frames are not approved yet:\n${notesToApprove(slug, held).join("\n")}\n  Retire once none is left, so no note is lost or left with no frame to be approved on` };
  let aside = path.join(canvasDir, "rounds", `retired-explore-${slug}-${now.toISOString().slice(0, 10)}`);
  for (let n = 2; existsSync(aside); n += 1) aside = path.join(canvasDir, "rounds", `retired-explore-${slug}-${now.toISOString().slice(0, 10)}-${n}`);
  mkdirSync(aside, { recursive: true });
  if (handedOver.length)
    writeFileSync(
      path.join(aside, HANDED_OVER_MARK),
      `${JSON.stringify({ at: now.toISOString(), notes: handedOver.map((one) => ({ id: one.id, frame: one.frame, to: one.movesTo })) }, null, 2)}\n`,
    );
  if (existsSync(folder)) renameSync(folder, path.join(aside, "explore"));
  if (existsSync(generated)) renameSync(generated, path.join(aside, path.basename(generated)));
  const unjoined = unjoinExploration({ canvasDir, slug });
  const own = path.join(canvasDir, "project", "canvases", `${slug}.ts`);
  /* A canvas that held only the exploration goes with it: the decided design lives on another canvas. */
  const removed = removeCanvas && !unjoined && existsSync(own);
  if (removed) setCanvasAside({ canvasDir, slug, aside: path.join(aside, "canvas") });
  /* The exploration's own canvas file reads the generated panels just set aside, so it goes aside too and leaves flows.ts: the
     canvas of the real screens is then declared afresh by snap.mjs under the same name, and keeps the pictures and comments. */
  const redeclare = !removed && !unjoined && existsSync(own) && readFileSync(own, "utf8").includes(`generated/explore-${slug}.json`);
  if (redeclare) {
    mkdirSync(path.join(aside, "canvas"), { recursive: true });
    renameSync(own, path.join(aside, "canvas", `${slug}.ts`));
    dropFromFlows(canvasDir, slug);
  }
  keepOutOfBuild(aside);
  writeOptionRegistry(canvasDir, { option });
  return { aside, unjoined, removed, redeclare, handedOver: handedOver.map((one) => ({ id: one.id, frame: one.frame, to: one.movesTo })) };
}

/**
 * After a retire that leaves the canvas's own screens declared: those of them whose sources changed since their pictures (the
 * exploration's work folded into the app) and that still claim copy the code no longer has (`staleClaims` in preflight-rules.mjs,
 * the preflight's own check). Said now, so every claim is fixed before the next round instead of being found by its live pass.
 * Returns the lines to print, none when every claim is current or the canvas cannot be read.
 */
export async function staleAfterRetire({ root, canvasDir, slug }) {
  try {
    const { declarationFor, loadDeclarations } = await import("./declarations.mjs");
    const { project } = await import("./dump-screens.mjs");
    const { detectLocales, loadProjectTexts, staleClaims } = await import("./preflight-rules.mjs");
    const { readMemory } = await import("./live-pass.mjs");
    const { sourceStamp } = await import("./pin-stamp.mjs");
    const picked = declarationFor(await loadDeclarations(canvasDir), slug);
    if (picked.error) return [];
    const declaration = project(picked.declaration);
    let shots = [];
    try {
      shots = JSON.parse(readFileSync(path.join(canvasDir, "shots", slug, "manifest.json"), "utf8")).shots ?? [];
    } catch {
      return [];
    }
    const locales = readSettingsSafe(canvasDir).settings?.locales ?? [];
    const texts = loadProjectTexts(root, (locales.length > 0 ? locales : detectLocales(root)).filter((file) => existsSync(file)));
    const hashes = new Map();
    const hashOf = (rel) => {
      if (!hashes.has(rel)) hashes.set(rel, sourceStamp(root, rel));
      return hashes.get(rel);
    };
    const { stale } = staleClaims({ root, screens: declaration.screens, declaration, shots, texts, memory: readMemory(canvasDir, slug), hashOf });
    if (stale.length === 0) return [];
    const frames = new Set(stale.map((one) => one.screen)).size;
    return [
      `Stale claims: ${stale.length} claim(s) on ${frames} of the canvas's own frame(s) are in none of their sources' current strings: ` +
        `those sources changed since the pictures were taken. Fix each claim in the declaration before the next round, whose preflight opens these frames first and stops on them:`,
      ...stale.map(
        (one) =>
          `  - ${one.screen}: "${one.claim}"` +
          (one.caseOnly
            ? ` (its current string "${one.closest}" in another case, which the round's live pass decides)`
            : one.closest
            ? ` (closest current string: "${one.closest}")`
            : one.elsewhere
              ? ` (still in ${one.elsewhere}, which its code no longer reaches)`
              : " (in no file now: copy that is gone, or data the app fetches, which the round's live pass decides)"),
      ),
    ];
  } catch (error) {
    return [`The canvas's own frames could not be checked for stale claims (${String(error?.message ?? error).split("\n")[0]}): the next round's preflight checks them`];
  }
}

/** The file a retire leaves in its aside folder naming the notes it handed over to the frames that show their fixes. */
export const HANDED_OVER_MARK = ".handed-over";

/**
 * The notes a retire of this canvas's exploration handed over (`HANDED_OVER_MARK` in each `rounds/retired-explore-<slug>-<date>/`):
 * a test on a frame id and a comment id, true for a note that retire listed on that frame, or null when none was handed over.
 * The capture planner (`planPins`) moves such a note to the first frame of its `shownOn` the canvas declares.
 */
export function handedOverNotes(canvasDir, slug) {
  const rounds = path.join(canvasDir, "rounds");
  /* A slug is lowercase letters, digits and dashes (`ID`), so it goes into the pattern as it is. */
  const own = new RegExp(`^retired-explore-${slug}-\\d{4}-\\d{2}-\\d{2}(?:-\\d+)?$`);
  let folders = [];
  try {
    folders = readdirSync(rounds, { withFileTypes: true }).filter((entry) => entry.isDirectory() && own.test(entry.name));
  } catch {
    return null;
  }
  const listed = new Set();
  for (const folder of folders) {
    try {
      const mark = JSON.parse(readFileSync(path.join(rounds, folder.name, HANDED_OVER_MARK), "utf8"));
      for (const one of Array.isArray(mark?.notes) ? mark.notes : []) if (typeof one?.id === "string" && typeof one?.frame === "string") listed.add(`${one.frame}\n${one.id}`);
    } catch {
      /* No mark: that retire handed nothing over. */
    }
  }
  return listed.size === 0 ? null : (frame, id) => listed.has(`${frame}\n${id}`);
}

/**
 * The review notes on the exploration's frames (its options, its context and today's frames, as the generated panels declare
 * them), worked or not: approving a note deletes it, so every one here still waits for the reviewer. `leaving` marks a note a
 * `--remove` listed, which leaves with its section at the next capture. `movesTo` is, for a worked note, the first frame of its
 * `shownOn` that is one of the canvas's own screens (not the exploration's, and photographed on this canvas): the retire hands
 * the note over to it. Returns `[{ id, frame, worked, leaving, movesTo }]`.
 */
export function explorationNotes(canvasDir, slug) {
  let generated;
  try {
    generated = JSON.parse(readFileSync(path.join(canvasDir, "generated", `explore-${slug}.json`), "utf8"));
  } catch {
    return [];
  }
  const frames = new Set([...(generated.flows ?? []), ...(generated.explorations ?? [])].flatMap((group) => (group.screens ?? []).map((screen) => screen.id)));
  let comments = [];
  try {
    const file = JSON.parse(readFileSync(path.join(canvasDir, "comments", `${slug}.json`), "utf8"));
    comments = Array.isArray(file) ? file : (file.comments ?? []);
  } catch {
    return [];
  }
  let photographed = new Set();
  try {
    photographed = new Set((JSON.parse(readFileSync(path.join(canvasDir, "shots", slug, "manifest.json"), "utf8")).shots ?? []).map((shot) => shot.screenId));
  } catch {
    /* No pictures: no frame of the canvas's own can show a fix. */
  }
  const removed = removedQuestions(canvasDir, slug);
  return comments
    .filter((one) => (one.kind === undefined || one.kind === "note") && frames.has(one.screenId))
    .map((one) => {
      const leaving = Boolean(removed?.(one.screenId, one.id));
      const worked = Boolean(one.consumedAt);
      const movesTo = worked && !leaving ? ((Array.isArray(one.shownOn) ? one.shownOn : []).find((frame) => !frames.has(frame) && photographed.has(frame)) ?? null) : null;
      return { id: one.id, frame: one.screenId, worked, leaving, movesTo };
    });
}

/** One line per note still waiting on the exploration's frames: what has to happen before the exploration can be retired. */
function notesToApprove(slug, notes) {
  return notes.map((one) =>
    one.leaving
      ? `  - ${one.id} on ${one.frame}: its frame was taken out with --remove or --remove-frame; ${toolCommand("snap.mjs")} --explore ${slug} once lets it leave with it`
      : one.worked
        ? `  - ${one.id} on ${one.frame}: worked, waiting for the reviewer to approve it on the canvas`
        : `  - ${one.id} on ${one.frame}: not worked yet: work it in a round (--drain ${one.id} --shown-on ${one.id}:<frame>), then the reviewer approves it`,
  );
}

/**
 * The canvas of the real screens is a first delivery: the screens the exploration's frames showed come back under new ids, so
 * against the exploration's pictures every one would wait as New. The review file forgets the reviewer's first visit and its
 * waiting queue (`nextWaiting` queues nothing before a visit), and keeps every comment. Returns true when it wrote.
 */
export async function firstDelivery({ canvasDir, slug }) {
  const { commentPaths, integrityProblem, updateCommentFile } = await import(pathToFileURL(coreFile("comment-file.mjs")).href);
  const paths = commentPaths(canvasDir, slug);
  if (!existsSync(paths.json)) return false;
  let wrote = false;
  await updateCommentFile(paths, (file) => {
    if (integrityProblem(file, slug) || (!file.viewedAt && Object.keys(file.waiting ?? {}).length === 0)) return null;
    const { viewedAt, waiting, ...rest } = file;
    void viewedAt;
    void waiting;
    wrote = true;
    return rest;
  }, `the exploration was retired: the canvas of the real screens is a first delivery`);
  return wrote;
}

/** A canvas's import and entry out of flows.ts, so the viewer no longer lists it and the next declaration writes it anew. */
function dropFromFlows(canvasDir, slug) {
  const flows = path.join(canvasDir, "project", "flows.ts");
  if (!existsSync(flows)) return;
  const ownImport = new RegExp(`^import .* from ["']\\./canvases/${slug}["'];?\\s*$`);
  const ownEntry = new RegExp(`^\\s*["']?${slug}["']?\\s*:\\s*[A-Za-z_$][\\w$]*,?\\s*$`);
  writeFileSync(flows, readFileSync(flows, "utf8").split("\n").filter((line) => !ownImport.test(line) && !ownEntry.test(line)).join("\n"));
}

/*
 * `option` is the project's option record (`adapter.option`). Its `registry(options, { canvasDir })` writes the registry of a
 * stack whose options are not React files: it gets every option (`{ slug, question, id, key, file }`) and returns
 * `{ file, text }`, `file` relative to design-canvas/, or null when the options need no registry (bundled into the canvas
 * runtime). Without one, today's React registry is written for `.tsx` options and nothing for any other kind.
 */
export function writeOptionRegistry(canvasDir, { option = TODAY_OPTION } = {}) {
  const exploreDir = path.join(canvasDir, "project", "explore");
  if (!existsSync(exploreDir)) return false;
  const all = [];
  for (const slug of readdirSync(exploreDir).sort()) {
    const read = readMap(canvasDir, slug);
    if (read.error) continue;
    for (const question of read.map.questions ?? [])
      for (const file of optionFiles(canvasDir, slug, question.id, option)) {
        const id = optionIdOf(file, option);
        all.push({ slug, question: question.id, id, key: `${slug}/${question.id}/${id}`, file });
      }
  }
  const writeIfChanged = (file, text) => {
    if (existsSync(file) && readFileSync(file, "utf8") === text) return false;
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, text);
    return true;
  };
  if (typeof option.registry === "function") {
    const own = option.registry(all, { canvasDir });
    return own ? writeIfChanged(path.resolve(canvasDir, own.file), own.text) : false;
  }
  if ((option.ext ?? ".tsx") !== ".tsx") return false;
  const lines = [];
  const entries = [];
  let n = 0;
  for (const one of all) {
    const name = `o${(n += 1)}`;
    const base = path.basename(one.file, path.extname(one.file));
    lines.push(`import * as ${name} from ${JSON.stringify(`../project/explore/${one.slug}/${one.question}/${base}`)};`);
    entries.push(`  ${JSON.stringify(one.key)}: ${name},`);
  }
  const text = `/**
 * Every exploration option the app renders, keyed \`<slug>/<question>/<option>\`. Written by snap.mjs --explore and the canvas's
 * hook from the files under design-canvas/project/explore/; never edited.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import type { ReactNode } from "react";
${lines.length ? `\n${lines.join("\n")}\n` : ""}
/* A state takes the real screen's props when the option is drawn inside it (\`CanvasSlot\`), and nothing on a page of its own. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const OPTIONS: Record<string, { page?: boolean | string; states?: Record<string, (props?: any) => ReactNode> }> = {
${entries.join("\n")}${entries.length ? "\n" : ""}};
`;
  return writeIfChanged(path.join(canvasDir, "generated", "explore.tsx"), text);
}

/**
 * A canvas of this name written by hand gets the round's exploration added to it (`{ join: true }`: the round calls
 * `joinExploration` once its generated file is written), so the Exploration tab sits beside the screens the reviewer already
 * works in. On the reviewer's word (`replace`) it is instead set aside, with its pictures and comments, under
 * `design-canvas/rounds/retired-<slug>-<date>/`, and its import and entry leave flows.ts, so the round writes the canvas anew.
 * Returns `{}` when there is nothing in the way, `{ join }`, or `{ aside }`.
 */
export function handCanvas({ canvasDir, slug, replace = false }) {
  const own = path.join(canvasDir, "project", "canvases", `${slug}.ts`);
  if (!existsSync(own) || readFileSync(own, "utf8").includes(`generated/explore-${slug}.json`)) return {};
  if (!replace) return { join: true };
  const waiting = notesWaiting(canvasDir, slug);
  if (waiting.length) return { error: waitingRefusal(slug, waiting) };
  return { aside: setCanvasAside({ canvasDir, slug, aside: path.join(canvasDir, "rounds", `retired-${slug}-${new Date().toISOString().slice(0, 10)}`) }) };
}

/**
 * The reviewer's notes still on a canvas: every note in its comment file, worked or not. Approving one deletes it, so a note
 * still here has not been approved, and nothing may set the canvas aside or take its frames away while one is.
 */
export function notesWaiting(canvasDir, slug) {
  try {
    const file = JSON.parse(readFileSync(path.join(canvasDir, "comments", `${slug}.json`), "utf8"));
    /* A note worked by removing its own frame is closed with it, never waiting (`removedNote`). */
    return (Array.isArray(file) ? file : (file.comments ?? []))
      .filter((one) => (one.kind === undefined || one.kind === "note") && !(one.removedAt && one.consumedAt))
      .map((one) => one.id);
  } catch {
    return [];
  }
}

const waitingRefusal = (slug, ids) =>
  `the ${slug} canvas still holds the reviewer's comment(s) ${ids.join(", ")}, not yet approved: work them and wait for the ` +
  `reviewer to approve them on the canvas before the canvas is set aside, so none leaves unseen`;

/**
 * A canvas set aside: its file, pictures and comments move into `aside`, and its import and entry leave flows.ts, so the viewer no
 * longer lists it. Nothing is deleted. Returns `aside`.
 */
export function setCanvasAside({ canvasDir, slug, aside }) {
  mkdirSync(aside, { recursive: true });
  for (const [from, to] of [
    [path.join(canvasDir, "project", "canvases", `${slug}.ts`), `${slug}.ts`],
    [path.join(canvasDir, "shots", slug), "shots"],
    [path.join(canvasDir, "comments", `${slug}.json`), "comments.json"],
    [path.join(canvasDir, "comments", slug), "comments"],
  ])
    if (existsSync(from)) renameSync(from, path.join(aside, to));
  dropFromFlows(canvasDir, slug);
  keepOutOfBuild(aside);
  return aside;
}

/**
 * Code set aside is never built: design-canvas/rounds/ sits inside the project's tsconfig `include`, so a retired option or canvas
 * file left as `.ts` or `.tsx` would still be type-checked by every build, and fail on imports that moved with it. Each one is
 * renamed `<name>.retired`; dropping that ending restores it.
 */
export function keepOutOfBuild(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const at = path.join(dir, entry.name);
    if (entry.isDirectory()) keepOutOfBuild(at);
    else if (/\.(?:tsx?|jsx?|mjs|cjs)$/.test(entry.name)) renameSync(at, `${at}.retired`);
  }
}

/** The lines `joinExploration` added to a canvas written by hand, so retiring the exploration leaves that canvas as it was. */
export function unjoinExploration({ canvasDir, slug }) {
  const own = path.join(canvasDir, "project", "canvases", `${slug}.ts`);
  if (!existsSync(own)) return false;
  const text = readFileSync(own, "utf8");
  const at = text.indexOf(JOIN_NOTE);
  if (at < 0) return false;
  writeFileSync(own, `${text.slice(0, at).replace(/\s*$/, "")}\n`);
  return true;
}

const JOIN_NOTE = "/* The exploration rounds of this canvas,";

/**
 * An exploration on a canvas written by hand: the round's explorations, and the hidden flow of today's frames they switch to, join
 * that canvas, next to its Grouped Screens and User Flows. Three lines at the end of its file, written once: an import of
 * `generated/explore-<slug>.json` and two that add its flows and explorations to the canvas's own. Every later round only
 * rewrites the generated file. Returns `{ joined }`, or `{ problem }` when the file names no canvas to add to.
 */
export function joinExploration({ canvasDir, slug }) {
  const own = path.join(canvasDir, "project", "canvases", `${slug}.ts`);
  const text = readFileSync(own, "utf8");
  const flows = path.join(canvasDir, "project", "flows.ts");
  const entry = existsSync(flows) ? new RegExp(`^\\s*["']?${slug.replace(/[-]/g, "\\-")}["']?\\s*:\\s*([A-Za-z_$][\\w$]*)\\s*,?\\s*$`, "m").exec(readFileSync(flows, "utf8"))?.[1] : null;
  const exported = [...text.matchAll(/^export const ([A-Za-z_$][\w$]*)\b/gm)].map((one) => one[1]);
  const name = entry && exported.includes(entry) ? entry : exported.length === 1 ? exported[0] : null;
  if (!name)
    return {
      problem: `design-canvas/project/canvases/${slug}.ts exports ${exported.length ? `several constants (${exported.join(", ")})` : "no constant"}, so the round cannot tell which canvas to add this exploration to: name it in flows.ts as ${slug}: <ItsConstant>`,
    };
  const data = `explore${slug.replace(/(^|-)([a-z0-9])/g, (_, __, letter) => letter.toUpperCase())}`;
  writeFileSync(
    own,
    `${text.replace(/\s*$/, "")}

${JOIN_NOTE} written by snap.mjs --explore from the question map: its explorations, and the
   hidden flow of today's frames each option switches to. */
import ${data} from "../../generated/explore-${slug}.json";
${name}.flows = [...${name}.flows, ...(${data}.flows as unknown as typeof ${name}.flows)];
${name}.explorations = [...(${name}.explorations ?? []), ...(${data}.explorations as unknown as NonNullable<typeof ${name}.explorations>)];
`,
  );
  return { joined: own };
}

/**
 * The reviewer's notes (not likes or dislikes) and likes on the frames a question owns, among the map's questions and the folders
 * beside it, with every comment of the canvas.
 */
async function notesOfQuestion(canvasDir, slug, questionId, ids) {
  return notesOn(canvasDir, slug, (frame) => ownerOf(ids, frame) === questionId);
}

/**
 * The reviewer's likes and dislikes on an exploration's frames that no round has acted on yet (`consumedAt` unset: only
 * `--next-round` spends them). A round run past them would rebuild options the reviewer already ruled in or out, so the round
 * refuses with one line per question, naming its verdicts and the `--next-round` command that acts on them. Returns
 * `{ lines }`, empty when every verdict was acted on (or none was given), or `{ error }` when the review file cannot be read.
 */
export async function unactedVerdictLines({ canvasDir, slug, map }) {
  const ids = (map?.questions ?? []).map((one) => one.id);
  if (ids.length === 0) return { lines: [] };
  const found = await notesOn(canvasDir, slug, (frame) => ownerOf(ids, frame) !== null);
  if (found.error) return { error: found.error };
  const open = found.comments.filter((one) => (one.kind === "like" || one.kind === "dislike") && !one.consumedAt && ownerOf(ids, one.screenId) !== null);
  const byQuestion = new Map();
  for (const one of open) {
    const question = ownerOf(ids, one.screenId);
    byQuestion.set(question, [...(byQuestion.get(question) ?? []), one]);
  }
  const lines = [];
  for (const [question, verdicts] of byQuestion) {
    const liked = [...new Set(verdicts.filter((one) => one.kind === "like").map((one) => optionOfFrame(canvasDir, slug, question, one.screenId)))];
    const said = verdicts.map((one) => `${one.kind} on ${one.screenId}`).join(", ");
    lines.push(
      `${question}: the reviewer's ${said} ${verdicts.length === 1 ? "has" : "have"} not been acted on by a next round, so this round would rebuild options they already judged: ` +
        `run ${toolCommand("explore-map.mjs")} --canvas ${slug} --next-round ${question} --keep ${liked.length > 0 ? liked.join(",") : "none"} --options <n> first, then this round`,
    );
  }
  return { lines };
}
/**
 * The option a frame of a question photographs (`<question>-<option>[-<state>]`): the longest option id of the question's
 * folder (`<n>-<name>.<ext>` files) the rest of the frame id starts with, else its leading `<n>-<word>`.
 */
const optionOfFrame = (canvasDir, slug, question, frame) => {
  const rest = String(frame).slice(question.length + 1);
  let names = [];
  try {
    names = readdirSync(path.join(canvasDir, "project", "explore", slug, question))
      .map((one) => one.replace(/\.[^.]+$/, ""))
      .filter((one) => /^\d+-/.test(one));
  } catch {
    /* No folder: fall back to the frame id's own shape. */
  }
  const known = names.filter((one) => rest === one || rest.startsWith(`${one}-`)).sort((a, b) => b.length - a.length)[0];
  return known ?? (/^\d+-[a-z0-9]+/.exec(rest)?.[0] ?? rest);
};

/** The reviewer's notes (not likes or dislikes) and likes on the frames `owned` accepts, with every comment of the canvas. */
async function notesOn(canvasDir, slug, owned) {
  const { commentPaths, integrityProblem, readCommentFile } = await import(pathToFileURL(coreFile("comment-file.mjs")).href);
  const review = await readCommentFile(commentPaths(canvasDir, slug));
  const changedOutside = integrityProblem(review, slug);
  if (changedOutside) return { error: changedOutside };
  /* With the verdicts given on the linked canvas of another project (`verdictsFrom`). */
  const read = readMap(canvasDir, slug);
  const host = await hostVerdicts({ canvasDir, slug, map: read.map });
  if (host.error) return { error: host.error };
  const comments = [...(review.comments ?? []), ...host.verdicts];
  const own = comments.filter((one) => owned(one.screenId));
  return {
    comments,
    notes: own.filter((one) => one.kind === undefined || one.kind === "note").map((one) => ({ id: one.id, frame: one.screenId, words: one.note ?? "" })),
    likes: own.filter((one) => one.kind === "like").map((one) => ({ id: one.id, frame: one.screenId, spent: Boolean(one.consumedAt) })),
  };
}

/**
 * A panel leaves, when every option was disliked or the reviewer's words remove it: the question goes out of the map, every file
 * of its folder goes aside under design-canvas/rounds/removed-explore-<slug>-<question>-<date>/ (renamed so no build reads it), and
 * the emptied folder stays beside the map holding a mark (`REMOVED_MARK`) with the ids of the notes listed here, which is how the
 * capture knows the question was removed (`removedQuestions`) and lets those notes go with it. Returns `{ aside, notes: [{ id, frame, words }], likes: [{ id, frame, spent }] }`, the notes
 * that leave at the next capture and the likes on options that leave with it, or `{ error }`.
 */
export async function removeQuestion({ canvasDir, slug, questionId, now = new Date(), option = TODAY_OPTION, capabilities }) {
  const read = readMap(canvasDir, slug);
  if (read.error) return { error: read.error };
  const questions = read.map.questions ?? [];
  if (!questions.some((one) => one.id === questionId))
    return { error: `--remove <question> names a question of the ${slug} map (${questions.map((one) => one.id).join(", ")})` };
  if (questions.length === 1)
    return { error: `${questionId} is the only question of the ${slug} map, so without it the exploration holds nothing: retire it instead (${toolCommand("explore-map.mjs")} --canvas ${slug} --retire)` };
  const folder = path.join(canvasDir, "project", "explore", slug, questionId);
  let folders = [];
  try {
    folders = readdirSync(path.dirname(folder), { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name);
  } catch {
    /* No folder yet. */
  }
  const found = await notesOfQuestion(canvasDir, slug, questionId, [...new Set([...questions.map((one) => one.id), ...folders])]);
  if (found.error) return { error: found.error };
  const day = now.toISOString().slice(0, 10);
  let aside = path.join(canvasDir, "rounds", `removed-explore-${slug}-${questionId}-${day}`);
  for (let n = 2; existsSync(aside); n += 1) aside = path.join(canvasDir, "rounds", `removed-explore-${slug}-${questionId}-${day}-${n}`);
  mkdirSync(aside, { recursive: true });
  if (existsSync(folder)) for (const name of readdirSync(folder)) renameSync(path.join(folder, name), path.join(aside, name));
  /* The question's entry goes with its files, its options' requirement plans included, so nothing planned is lost. */
  writeFileSync(path.join(aside, "question.json"), `${JSON.stringify(questions.find((one) => one.id === questionId), null, 2)}\n`);
  keepOutOfBuild(aside);
  mkdirSync(folder, { recursive: true });
  writeFileSync(path.join(folder, REMOVED_MARK), `${JSON.stringify({ at: now.toISOString(), notes: found.notes.map((one) => one.id) }, null, 2)}\n`);
  writeFileSync(read.file, `${JSON.stringify(durableMap({ ...read.map, questions: questions.filter((one) => one.id !== questionId) }), null, 2)}\n`);
  writeOptionRegistry(canvasDir, { option });
  const question = questions.find((one) => one.id === questionId);
  /* A DOM slot (`at`) has no lines in the app's file to take out. */
  return { aside, notes: found.notes, likes: found.likes, slot: slottedIn(question, capabilities) && !question.at ? slotLines(slug, question) : null };
}

/**
 * Exploration frames leave on the reviewer's word, with their notes: each frame is recorded (`removedFramesFile`) with the ids of
 * the notes listed here, which is how the capture and the preflight know to let those notes go once the frame is out of the
 * declaration (`removedFrames`). `declaration` is the canvas's, expanded. Only frames of its explorations are taken; a frame of its
 * flows is refused, and so is a section's last option, which leaves with the whole section (`--remove`). Returns
 * `{ file, notes: [{ id, frame, words }], likes: [{ id, frame, spent }] }`, or `{ error }`; nothing is written on an error.
 */
export async function removeFrames({ canvasDir, slug, frames, declaration, now = new Date() }) {
  const named = [...new Set(frames)];
  if (named.length === 0) return { error: "--remove-frame <frame>[,<frame>] names the exploration frames to remove" };
  const explorations = declaration?.explorations ?? [];
  const inFlows = new Set((declaration?.flows ?? []).flatMap((flow) => (flow.screens ?? []).map((screen) => screen.id)));
  const inExplorations = new Set(explorations.flatMap((one) => (one.screens ?? []).map((screen) => screen.id)));
  for (const frame of named) {
    if (inExplorations.has(frame)) continue;
    if (inFlows.has(frame))
      return { error: `${frame} is a frame of the ${slug} canvas's Grouped Screens or User Flows, which --remove-frame does not take: it removes exploration frames only` };
    return { error: `${frame} is not a frame of an exploration of the ${slug} canvas (name it while it is still declared)` };
  }
  const map = readMap(canvasDir, slug);
  const questions = map.error ? [] : (map.map.questions ?? []).map((one) => one.id);
  for (const exploration of explorations) {
    const options = (exploration.screens ?? []).filter((screen) => !screen.context);
    const taken = options.filter((screen) => named.includes(screen.id));
    if (taken.length === 0 || taken.length < options.length) continue;
    const question = exploration.question ?? exploration.id;
    /* A section written by hand has no question for --remove: taking its last option here empties it, and it leaves. */
    if (!questions.includes(question)) continue;
    return {
      error:
        `${taken.map((screen) => screen.id).join(", ")} ${taken.length === 1 ? "is the only option" : "are every option"} of the ${exploration.id} section, ` +
        `so the whole section leaves: ${toolCommand("explore-map.mjs")} --canvas ${slug} --remove ${question}`,
    };
  }
  const found = await notesOn(canvasDir, slug, (frame) => named.includes(frame));
  if (found.error) return { error: found.error };
  const record = readRemovedFrames(canvasDir, slug);
  for (const frame of named) {
    const before = Array.isArray(record[frame]?.notes) ? record[frame].notes : [];
    record[frame] = { at: now.toISOString(), notes: [...new Set([...before, ...found.notes.filter((one) => one.frame === frame).map((one) => one.id)])] };
  }
  const file = removedFramesFile(canvasDir, slug);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify({ frames: record }, null, 2)}\n`);
  return { file, notes: found.notes, likes: found.likes };
}

/**
 * The two lines that wrap a slotted element, in the one form that is a local line to the overlay (the marker ends the line) and
 * draws nothing. The opening line is inside the slot's own children, so its marker is an empty JSX expression with no space before
 * it (a space there is drawn). The closing line's marker depends on what holds the element: inside another element (or an outer
 * slot) it is JSX children, so `{/* ... *\/}` again; as the outermost element of an expression (after `return (`, `=> (`, `? (`,
 * `&& (`, `=`, `={`, a JSX `{`) it is JavaScript, so a line comment (`{...}` there does not compile, and a bare block comment inside JSX is drawn as text).
 * `outermost` says which, read from the code line before the element. Returns `{ open, close, other }`, `other` the closing line
 * for the other case.
 */
export function slotForm(name, { outermost = false } = {}) {
  const inside = "</CanvasSlot>{/* design-canvas:local */}";
  const outside = "</CanvasSlot> // design-canvas:local";
  return {
    open: `<CanvasSlot name="${name}" props={{ <the values the options need> }}>{/* design-canvas:local */}`,
    close: outermost ? outside : inside,
    other: outermost ? inside : outside,
  };
}

/** Whether the element at `line` (1-based) of `text` is the outermost element of an expression: the code line before it opens one. */
export function outermostAt(text, line) {
  const lines = String(text ?? "").split("\n");
  for (let at = line - 2; at >= 0; at -= 1) {
    const code = lines[at].replace(/\/\/.*$/, "").trim();
    if (!code || /^\{?\/\*.*\*\/\}?$/.test(code)) continue;
    /* JavaScript expects an expression next: an opening parenthesis, bracket or brace (`={`, a JSX `{`), an assignment, a
       return, an arrow, a comma or an operator. Anything else (a tag's `>`, text) leaves the element in JSX children. */
    return /(?:[([{,=?:]|\breturn|=>|&&|\|\|)$/.test(code);
  }
  return true;
}

/**
 * Slot lines of this slot written in a form that draws something: a space before the marker's `{/* ... *\/}`, or a statement's
 * `;` left on the last line inside the slot (inside JSX it is text, drawn on every frame of the page).
 */
export function slotLineProblems(text, name) {
  const problems = [];
  const lines = String(text ?? "").split("\n");
  lines.forEach((line, at) => {
    if (!/<\/?CanvasSlot\b/.test(line) || !line.includes("design-canvas:local")) return;
    if (/<CanvasSlot\b/.test(line) && !line.includes(`"${name}"`)) return;
    if (/>\s+\{\s*\/\*\s*design-canvas:local/.test(line))
      problems.push(`line ${at + 1}: a space before {/* design-canvas:local */} is drawn on the screen: write the marker right after the tag ("${line.trim().replace(/>\s+\{/, ">{")}")`);
  });
  /* The closing line of this slot: the `</CanvasSlot>` that matches its opening one, nested slots counted. */
  const open = lines.findIndex((line) => /<CanvasSlot\b/.test(line) && line.includes(`"${name}"`));
  if (open >= 0) {
    let depth = 0;
    for (let at = open; at < lines.length; at += 1) {
      depth += (lines[at].match(/<CanvasSlot\b/g) ?? []).length - (lines[at].match(/<\/CanvasSlot>/g) ?? []).length;
      if (depth > 0) continue;
      if (at > open && /;\s*(?:\/\/.*)?$/.test(lines[at - 1]))
        problems.push(
          `line ${at}: the element's statement ends with ";" inside the slot, where it is drawn as text on every frame: put the ";" on a line of ` +
            `its own after the slot's closing line (the same code, one line break more)`,
        );
      break;
    }
  }
  return problems;
}

/**
 * The line (1-based) where the element starting at `line` ends, read from its indentation: the line itself when it closes there,
 * else the first later line at its indentation that closes a tag. Null when it cannot be told.
 */
function elementEnd(lines, line) {
  const start = lines[line - 1] ?? "";
  const indent = start.length - start.trimStart().length;
  /* A line comment after the element (`<p>Card</p>; // note`) is not part of it. */
  const own = start.trim().replace(/\s+\/\/.*$/, "");
  if (/\/>[;,)]*\s*$/.test(own) || /^<([A-Za-z][\w.]*)\b.*<\/\1>[;,)]*\s*$/.test(own)) return line;
  for (let at = line; at < lines.length; at += 1) {
    const text = lines[at];
    if (!text.trim()) continue;
    const here = text.length - text.trimStart().length;
    if (here < indent) return null;
    if (here === indent && /^(?:<\/|\/>)/.test(text.trim())) return at + 1;
  }
  return null;
}

/**
 * The slots of these questions, before anything is photographed: one missing gets the exact two lines to write around its element
 * (`slotForm`), one in place but written so it draws something is named by its line. Empty when every slot is in place.
 * `kind` is how the project writes a slot (`slotKindOf`): today's JSX lines are checked line by line; a DOM slot has no lines
 * in the app's file (the runtime places the option at the map's `at`); any other form is in place once the file names the slot.
 */
export function slotProblems({ root, slug, questions, kind = "jsx" }) {
  const problems = [];
  if (kind === "dom") return problems;
  for (const question of questions) {
    const [file, line] = [question.slot.replace(/:\d+$/, ""), Number(question.slot.split(":").pop())];
    const text = existsSync(path.join(root, file)) ? readFileSync(path.join(root, file), "utf8") : "";
    const name = `${slug}/${question.id}`;
    if (kind !== "jsx") {
      if (!new RegExp(`["']${name.replace(/[-/]/g, "\\$&")}["']`).test(text))
        problems.push(
          `${question.id}: its options are drawn inside ${file}, at line ${line}, and the slot is not there yet: wrap the element on that line in the ` +
            `canvas's slot named "${name}", in the form this app's code writes it, on lines marked design-canvas:local that never reach a commit`,
        );
      continue;
    }
    if (new RegExp(`<CanvasSlot\\b[^>]*name=\\{?["'\`]${name.replace(/[-/]/g, "\\$&")}["'\`]`).test(text)) {
      problems.push(...slotLineProblems(text, name).map((one) => `${question.id}: ${file} ${one}`));
      continue;
    }
    const outer = outermostAt(text, line);
    const form = slotForm(name, { outermost: outer });
    const where = (first) => (first ? "the outermost element of its expression (after return (, => (, ? (, =, ={ or a JSX {)" : "inside another element or another slot");
    /* A statement's ";" on the element's last line would sit inside the slot, drawn as text: it moves to a line of its own first. */
    const end = elementEnd(text.split("\n"), line);
    const tail = end ? /;\s*(\/\/.*)?$/.exec(text.split("\n")[end - 1]) : null;
    if (tail) {
      problems.push(
        `${question.id}: the element at ${file}:${line} ends its statement with ";"${tail[1] ? " and a comment" : ""} on line ${end}, which inside the slot ` +
          `would be drawn as text on every frame. First put that ";"${tail[1] ? " and its comment" : ""} on a line of its own after the element (the same code, ` +
          `one line break more; it changes a line of the team's file, so --done says to put it back), then wrap the element:\n` +
          `      ${form.open}\n` +
          `      ...the element at ${file}:${line}, without its ";"${tail[1] ? " and comment" : ""}...\n` +
          `      ${form.close}\n` +
          `      ;${tail[1] ? ` ${tail[1]}` : ""}\n` +
          `    With the import, also marked: import { CanvasSlot } from "<path to>/design-canvas/project/canvas-slot"; // design-canvas:local`,
      );
      continue;
    }
    problems.push(
      `${question.id}: its options are drawn inside ${file}, at line ${line}, and the slot is not there yet. Wrap the element on that line, its ` +
        `own line untouched, in two lines that never reach a commit, written exactly so (they draw nothing):\n` +
        `      ${form.open}\n` +
        `      ...the element at ${file}:${line}...\n` +
        `      ${form.close}\n` +
        `    That closing line is for an element ${where(outer)}; for one ${where(!outer)}, it is: ${form.other}\n` +
        `    With the import, also marked: import { CanvasSlot } from "<path to>/design-canvas/project/canvas-slot"; // design-canvas:local`,
    );
  }
  return problems;
}

/**
 * A ";" the slot made move: the line right after this slot's closing line holds only a ";" (and maybe its comment), which the slot
 * instructions put there. Returns `{ file, line, element }` (the ";" line, and the element's last line it belongs on), or null.
 */
export function movedSemicolon(root, slug, question) {
  const file = question.slot.replace(/:\d+$/, "");
  let lines;
  try {
    lines = readFileSync(path.join(root, file), "utf8").split("\n");
  } catch {
    return null;
  }
  const open = lines.findIndex((line) => /<CanvasSlot\b/.test(line) && line.includes(`"${slug}/${question.id}"`));
  if (open < 0) return null;
  let depth = 0;
  for (let at = open; at < lines.length; at += 1) {
    depth += (lines[at].match(/<CanvasSlot\b/g) ?? []).length - (lines[at].match(/<\/CanvasSlot>/g) ?? []).length;
    if (depth > 0) continue;
    return /^\s*;\s*(?:\/\/.*)?$/.test(lines[at + 1] ?? "") ? { file, line: at + 2, element: at } : null;
  }
  return null;
}

/** Where a slotted question's two `CanvasSlot` lines sit, in words: its name, its file and the line its element was on. */
export const slotLines = (slug, question) => {
  const file = question.slot.replace(/:\d+$/, "");
  return `<CanvasSlot name="${slug}/${question.id}"> in ${file} (around line ${question.slot.split(":").pop()})`;
};

/**
 * What a retire does to options built here and photographed on another project's canvas (`verdictsFrom`): that canvas keeps
 * only its own screens, and a screen of this app sits there only as an exploration's option page or behind a frame's switch,
 * never as one of its grouped screens (`drawnFromOtherApp` in project-settings.mjs). So the designs leave that canvas, and the
 * picks show only on this project's canvas of the real screens. Said in the result the reviewer sees, by `--done` before the
 * retire and by `--retire` itself.
 */
export function leavesHostCanvas(slug, host, { retired = false } = {}) {
  const canvas = `the ${host.canvas ?? "<its slug>"} canvas of ${host.root}`;
  return (
    (retired
      ? `The ${slug} designs are off ${canvas} now: its frames of the retired option pages can no longer be retaken. `
      : `The ${slug} designs leave ${canvas} at the retire, and none comes back. `) +
    `That canvas keeps only its own screens, and a screen of this app sits there only behind a frame's switch, never as one of its grouped screens. ` +
    `The picks show on this project's canvas of the real screens instead.`
  );
}

/**
 * When the exploration is done: the steps that fold the picked designs into the app and retire the exploration,
 * one per question. The rounds already sent away what was not wanted (a like is spent by the round that acted on it), so a
 * question's pick is what remains: its one option once down to one, else its options with a like no round has acted on yet, else
 * the reviewer is asked which of the remaining ones goes in. Returns `{ text }`, or `{ error }` when the review file cannot be read.
 */
export async function doneSteps({ canvasDir, slug, map, option = TODAY_OPTION, capabilities }) {
  const ids = (map.questions ?? []).map((one) => one.id);
  const found = await notesOfQuestion(canvasDir, slug, null, ids);
  if (found.error) return { error: found.error };
  /* Steps are numbered as they are written: the approvals come first only when a note still waits. */
  let n = 0;
  const numbered = (text) => `${(n += 1)}. ${text}`;
  const lines = [`${slug} is done. Fold the picked designs into the app, then retire the exploration:`, ""];
  /* A note the retire would take the frame from is approved first: --retire refuses while one waits. A worked note whose fix is
     shown on one of the canvas's own screens is not: the retire hands it over to that frame (the retire step says so). */
  const notes = explorationNotes(canvasDir, slug);
  const handedOver = notes.filter((one) => one.movesTo);
  const held = notes.filter((one) => !one.movesTo);
  if (held.length) lines.push(numbered("Have the reviewer approve every note on the exploration's frames, on the canvas, before anything else (--retire refuses while one waits):"), ...notesToApprove(slug, held));
  lines.push(numbered("Build each pick into the app's own files (a section down to one option is its pick, with or without a like):"));
  /* Each option's file name by `<question>/<id>`: the stack's own kind of file (`adapter.option`). */
  const fileNames = new Map();
  const namesOf = new Map(
    (map.questions ?? []).map((question) => {
      const files = optionFiles(canvasDir, slug, question.id, option);
      for (const one of files) fileNames.set(`${question.id}/${optionIdOf(one, option)}`, path.basename(one));
      return [question.id, files.map((one) => optionIdOf(one, option))];
    }),
  );
  /* Options that each span several key screens are judged once per option, on whichever page the verdict sits: a like there is the
     pick of that option on every page it spans. */
  const spans = optionLinks(map.questions ?? [], (question) => namesOf.get(question.id));
  const of = new Map(
    (map.questions ?? []).map((question) => {
      const names = namesOf.get(question.id);
      const pages = (name) => spans.get(question.id).filter((other) => namesOf.get(other).includes(name));
      const liked = names.filter((name) =>
        found.comments.some(
          (one) =>
            one.kind === "like" &&
            !one.consumedAt &&
            pages(name).some((page) => ownerOf(ids, one.screenId) === page && (one.screenId === `${page}-${name}` || String(one.screenId).startsWith(`${page}-${name}-`))),
        ),
      );
      return [question.id, { names, liked }];
    }),
  );
  /* One pick for a section and its variations: a section of other ways to do one option (`variationsOf`, or its record once the field
     was cleared) redesigns the same thing as the section it came from, so a like in either answers both and the reviewer is not
     asked again. Two sections that only share a slot are not linked: one may be a state inside the other. */
  const recorded = readVariations(canvasDir, slug);
  const parentOf = (question) => (question.variationsOf ?? recorded[question.id]?.option ?? "").split("/")[0] || null;
  const sameElement = (a, b) => a.id !== b.id && (parentOf(a) === b.id || parentOf(b) === a.id);
  const file = (question, name) => `design-canvas/project/explore/${slug}/${question.id}/${fileNames.get(`${question.id}/${name}`) ?? `${name}.tsx`}`;
  const questions = map.questions ?? [];
  const linked = (question) => questions.filter((other) => sameElement(question, other));
  /* Its own pick: an open like, else its one option once it is down to one (its like may be spent by the round that refined it). */
  const ownPick = (question) => {
    const { names, liked } = of.get(question.id);
    return liked.length > 0 ? { names: liked, how: "the like in" } : names.length === 1 ? { names, how: "the one option left in" } : null;
  };
  const warned = new Set();
  for (const question of questions) {
    const { names, liked } = of.get(question.id);
    const where = slottedIn(question, capabilities) ? `in place of the element at ${question.slot}` : question.today ? `on ${question.today.route}` : "as the new page it stands for";
    /* A like in each of two linked sections is two picks for one element: a real choice, the reviewer's. */
    const rival = liked.length > 0 ? linked(question).find((other) => of.get(other.id).liked.length > 0) : null;
    if (rival) {
      if (!warned.has(rival.id))
        lines.push(
          `   - ${question.surface} and ${rival.surface} redesign the same element and each has a like (${[question, rival].flatMap((one) => of.get(one.id).liked.map((name) => file(one, name))).join(", ")}): ` +
            `only one goes in, so ask the reviewer which, ${where}`,
        );
      warned.add(question.id);
      continue;
    }
    /* Answered by a linked section: its open like, or, for the section the variations came from, the variations' own pick (they
       refine one of its options, so their pick is the later word). */
    const answeredBy =
      liked.length > 0
        ? null
        : (linked(question).find((other) => of.get(other.id).liked.length > 0) ?? linked(question).find((other) => parentOf(other) === question.id && ownPick(other)));
    const picks = liked.length > 0 ? liked : !answeredBy && names.length === 1 ? names : [];
    if (picks.length > 0) lines.push(`   - ${question.surface}: ${picks.map((name) => file(question, name)).join(", ")}, ${where}`);
    else if (answeredBy) {
      const pick = ownPick(answeredBy);
      lines.push(
        `   - ${question.surface}: answered by ${pick.how} ${answeredBy.surface} (${pick.names.map((name) => file(answeredBy, name)).join(", ")}), which redesigns the same element: one pick goes in, nothing to ask`,
      );
    } else if (names.length > 0) lines.push(`   - ${question.surface}: ${names.length} options remain (${names.join(", ")}): ask the reviewer which one goes in, ${where}`);
    else lines.push(`   - ${question.surface}: no options left: ask the reviewer what goes in`);
  }
  /* One order: the canvas of the real screens can only be declared once the exploration is retired, and it is declared by the
     same command that declares every canvas, never written by hand. A canvas written by hand that the exploration joined keeps its
     own screens and is captured as it is. */
  const own = path.join(canvasDir, "project", "canvases", `${slug}.ts`);
  const joined = existsSync(own) && readFileSync(own, "utf8").includes(JOIN_NOTE);
  /* A DOM slot (`at`) left no lines in the app's file. */
  const slots = (map.questions ?? []).filter((question) => slottedIn(question, capabilities) && !question.at);
  /* Options photographed on another project's canvas leave it at the retire: the reviewer hears that result before it happens. */
  const host = hostLink(canvasDir, map);
  const routes = [...new Set((map.questions ?? []).filter((question) => question.today?.route).map((question) => question.today.route.split("?")[0]))];
  lines.push(
    numbered("Take out the CanvasSlot lines the exploration added (the two design-canvas:local lines around each, and the CanvasSlot import once no slot is left in its file), so the app's own element is what renders:"),
    ...slots.flatMap((question) => {
      const moved = movedSemicolon(path.dirname(canvasDir), slug, question);
      return [
        `   - ${slotLines(slug, question)}`,
        ...(moved
          ? [`     and put the ";" of ${moved.file}:${moved.line} back at the end of the element's last line (line ${moved.element}, right above the slot's closing line), where the team's file has it: it was moved for the slot`]
          : []),
      ];
    }),
    `   - and any <CanvasSlot name="${slug}/..."> left by a section taken out with --remove`,
    ...(host
      ? [
          numbered(
            `Before the retire, ask the reviewer in the result they will see, never the mechanism: ${leavesHostCanvas(slug, host)} ` +
              `Retire only once they agree; until then the exploration stays on that canvas as it is.`,
          ),
        ]
      : []),
    numbered(`Retire the exploration: ${toolCommand("explore-map.mjs")} --canvas ${slug} --retire (with --remove-canvas only when the picks live on another canvas).`),
    `   - a note on the exploration's frames worked with --shown-on one of the canvas's own screens needs no approval first: the retire hands it over and the capture after it moves it to that frame, where the reviewer approves it` +
      (handedOver.length ? ` (${handedOver.map((one) => `${one.id} to ${one.movesTo}`).join(", ")})` : ""),
    joined
      ? numbered(`Capture the ${slug} canvas, which keeps its own screens: ${toolCommand("round.mjs")} --canvas ${slug}.`)
      : numbered(`Declare and capture the canvas of the real screens in one command: ${toolCommand("snap.mjs")} --canvas ${slug} --routes ${routes.length ? routes.join(",") : "<the pages the picks live on>"}. ` +
          `Never write that canvas by hand. With --remove-canvas, capture the canvas the picks live on instead (${toolCommand("round.mjs")} --canvas <its slug>).`),
    numbered("Show the reviewer the result."),
  );
  return { text: lines.join("\n") };
}

/**
 * Writes the starter option files of the pages a map draws now (explore-brief.mjs `starterFiles`), never over a file holding
 * other text, writes the skill's icon module first when there is none yet so a starter may import it, records each starter so a
 * look run can tell a page nobody has designed yet, and says what it wrote.
 */
export async function writeStarters({ root, canvasDir, slug, map, directions, looks }) {
  const { packIconsFile, packIconsModule } = await import("./explore-assets.mjs");
  const icons = packIconsFile(canvasDir);
  if (!existsSync(icons)) {
    mkdirSync(path.dirname(icons), { recursive: true });
    writeFileSync(icons, packIconsModule({}));
  }
  const files = starterFiles({ root, canvasDir, slug, map, directions, looks, packIcons: true });
  const { isStarter, recordStarters } = await import("./option-lint.mjs");
  /* A starter nobody has changed is written again from the plan as it is now; a file with a design in it is never touched. */
  const renewed = files.filter((one) => existsSync(one.file) && isStarter({ root, canvasDir, slug, file: one.file }) && readFileSync(one.file, "utf8") !== one.text);
  for (const one of renewed) writeFileSync(one.file, one.text);
  const done = writeOptionFiles(files.filter((one) => !renewed.includes(one)));
  done.written.push(...renewed.map((one) => one.file));
  recordStarters({ root, canvasDir, slug, files: files.filter((one) => !done.kept.includes(one.file)) });
  for (const file of done.written) console.log(`wrote ${path.relative(root, file)}, a starter that passes the option check: its font, the theme variables the product reads under data-look, and the slot's props`);
  if (done.same.length) console.log(`${done.same.length} starter file(s) already held the same text.`);
  for (const file of done.kept) console.log(`kept ${path.relative(root, file)}: it holds a design already, so no starter was written over it`);
}

const isMain = (() => {
  try {
    return Boolean(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
})();

/* The command line runs once this module has finished loading: a platform adapter imports this module, and the command line
   loads the adapter, so awaiting it at the top level would wait on itself. */
if (isMain) void (async () => {
  const argv = process.argv.slice(2);
  const argOf = (name) => {
    const at = argv.indexOf(`--${name}`);
    return at === -1 ? null : argv[at + 1];
  };
  const has = (name) => argv.includes(`--${name}`);
  /* A flag this tool does not read is refused, never ignored: an ignored action flag would fall through to --check and exit 0. */
  {
    const valued = ["canvas", "project", "next-round", "keep", "restore", "options", "remove", "remove-frame", "verdicts-from", "verdicts-canvas", "plan", "from-chat", "brief", "beside", "references", "assets-brief", "pages", "directions", "most", "since", "direction", "builder-done", "verdict", "why", "apps", "ask-join", "join", "join-project"];
    const plain = ["check", "print", "done", "retire", "remove-canvas", "asked-for-more", "seen", "go", "next-pages", "from-directions", "start", "base-ready", "base", "force", "ask-references", "no-references", "estimate", "wait-builders"];
    const unknown = [];
    for (let at = 0; at < argv.length; at += 1) {
      /* Values follow their flag; only --project also reads as --project=<root>, as every tool does. */
      if (argv[at].startsWith("--project=")) continue;
      const name = argv[at].startsWith("--") ? argv[at].slice(2) : null;
      if (name === null || ![...valued, ...plain].includes(name)) unknown.push(argv[at]);
      else if (valued.includes(name)) at += 1;
    }
    if (unknown.length) {
      console.error(
        `explore-map: ${unknown.map((one) => JSON.stringify(one)).join(", ")}: not an argument this tool reads. It reads ` +
          `--canvas <slug> with one of: --check, --print, --next-round <question> --keep <ids | none> --options <n> [--restore <ids>] ` +
          `[--asked-for-more] [--from-chat "<why>"], --remove <question>, --remove-frame <frame>[,<frame>], --done, --retire [--remove-canvas], --plan <question>/<n>, --seen, ` +
          `--from-directions, --go, --next-pages, --brief <direction>, --beside <direction>, --start [--references <folder>], --ask-references, --no-references, --assets-brief "<the product in one line>" [--apps "<product>,<product>"], --base [--force], --base-ready, --estimate --pages <n> --directions <n>, --wait-builders [--direction <id>] [--since now] [--most <seconds>], --builder-done <direction> [--verdict pass|fail] [--why "<one line>"], --ask-join <canvas> [--join-project <root>], --join <canvas> [--join-project <root>]; ` +
          `--verdicts-from <root> --verdicts-canvas <slug>; and --project <root>`,
      );
      process.exit(2);
    }
  }
  const slug = argOf("canvas");
  if (!slug || !ID.test(slug)) {
    console.error("explore-map: --canvas <slug> names the canvas the map is for");
    process.exit(2);
  }
  const { root, canvasDir } = projectFrom();
  try {
    emptyRoutes = new Set(pagesShown({ canvasDir }).pages.filter((one) => one.empty && one.route).map((one) => pathOf(one.route)));
  } catch {}
  /* The designer's wait for its builders: returns once every waited builder said done (--builder-done) after its last start, or
     stopped without saying done. A look record alone never ends it: a builder looks many times while it fixes. */
  if (has("wait-builders")) {
    const { lastLookFile } = await import("./explore-look.mjs");
    let ids = [];
    try {
      ids = builderPromptIds(JSON.parse(readFileSync(directionsFile(canvasDir, slug), "utf8")).directions, null);
    } catch {}
    if (!ids.length) {
      console.error(`explore-map: no directions to wait for in ${slug}'s directions.json`);
      process.exit(2);
    }
    /* --direction <id>[,<id>]: only the builders sent back; the others keep the done record they have. */
    const named = String(argOf("direction") ?? "").split(",").map((one) => one.trim()).filter(Boolean);
    if (named.length) {
      const unknownIds = named.filter((one) => !ids.includes(one));
      if (unknownIds.length) {
        console.error(`explore-map: --direction ${unknownIds.join(", ")}: not a direction of ${slug} (${ids.join(", ")})`);
        process.exit(2);
      }
      ids = named;
    }
    const goTime = Date.parse(readJsonSafe(path.join(canvasDir, "rounds", `explore-${slug}.go.json`))?.go?.at ?? "") || 0;
    const most = Math.min(Number(argOf("most")) || 540, 570) * 1000;
    const began = Date.now();
    /* A wait begun right after the last one ended continues it, so waits run one after another answer as one wait. */
    const waitFile = builderWaitFile(canvasDir, slug);
    const prior = readJsonSafe(waitFile);
    const priorEnded = Date.parse(prior?.ended ?? "");
    const chained = Number.isFinite(priorEnded) && began >= priorEnded && began - priorEnded <= WAIT_CHAIN_MS;
    const chainBegan = chained ? Date.parse(prior?.began ?? "") || began : began;
    /* --since now: a builder was just sent back, so a verdict from before the wait counts only once no new start came. */
    const sinceArg = argOf("since");
    let anchor = null;
    if (sinceArg === "now") anchor = chained ? Date.parse(prior?.anchor ?? "") || chainBegan : chainBegan;
    else if (sinceArg) anchor = Date.parse(sinceArg) || null;
    const record = (ended) => {
      try {
        mkdirSync(path.dirname(waitFile), { recursive: true });
        writeFileSync(waitFile, `${JSON.stringify({ began: new Date(chainBegan).toISOString(), anchor: anchor === null ? null : new Date(anchor).toISOString(), ended })}\n`);
      } catch {}
    };
    record(null);
    const finish = (code) => {
      record(new Date().toISOString());
      process.exit(code);
    };
    const sendBack = `send that builder back with a message whose first step is ${toolCommand("explore-map.mjs")} --canvas ${slug} --brief <its id>, so its new start is recorded`;
    for (;;) {
      const now = Date.now();
      const state = [];
      for (const id of ids) {
        const done = readJsonSafe(builderDoneFile(canvasDir, slug, id));
        const look = readJsonSafe(lastLookFile(canvasDir, slug, id));
        const verdict = builderWaitState({
          start: Date.parse(readJsonSafe(builderStartFile(canvasDir, slug, id))?.at ?? "") || 0,
          goTime,
          done,
          activity: await builderActivity({ root, canvasDir, slug, id }),
          waited: chainBegan,
          anchor,
          now,
        });
        state.push({ id, verdict, why: done?.why ?? null, look: look?.verdict ?? null });
      }
      const of = (verdict) => state.filter((one) => one.verdict === verdict);
      const building = of("building").map((one) => one.id);
      if (state.every((one) => one.verdict === "pass")) {
        console.log(`every builder said done with LOOK PASS: ${ids.join(", ")}. Look at the new pages side by side, then run the round.`);
        finish(0);
      }
      if (!building.length) {
        const lines = [];
        if (of("pass").length) lines.push(`passed: ${of("pass").map((one) => one.id).join(", ")}.`);
        for (const one of of("fail")) lines.push(`${one.id} said done on LOOK FAIL: ${one.why || "no reason given (its builder's report says the line)"}.`);
        for (const one of of("silent"))
          lines.push(`${one.id} stopped without saying done: no done record, no look and no change to its files for ${Math.round(WAIT_SILENT_MS / 60000)} min (its last look: ${one.look ? `LOOK ${String(one.look).toUpperCase()}` : "none"}).`);
        lines.push(
          `Take each up now: fix its line, or write into the plan why an action is dropped, then ${sendBack}. Wait for every builder you sent in one call (--direction <id>,<id> --since now), never two waits in a row.`,
        );
        console.log(lines.join("\n"));
        finish(1);
      }
      if (Date.now() - began > most) {
        console.log(`still building after ${Math.round((Date.now() - began) / 60000)} min: ${building.join(", ")}. Run --wait-builders again.`);
        finish(3);
      }
      await new Promise((done) => setTimeout(done, 5000));
    }
  }
  /* A builder's last step: it says it is done, pass or fail, which is what ends the designer's wait. A pass is refused unless the
     builder's last look passed after its start. */
  if (has("builder-done")) {
    const { lastLookFile } = await import("./explore-look.mjs");
    const id = String(argOf("builder-done") ?? "").trim();
    let ids = [];
    try {
      ids = builderPromptIds(JSON.parse(readFileSync(directionsFile(canvasDir, slug), "utf8")).directions, null);
    } catch {}
    if (!id || !ids.includes(id)) {
      console.error(`explore-map: --builder-done ${id || "<direction>"}: not a direction of ${slug}${ids.length ? ` (${ids.join(", ")})` : ""}`);
      process.exit(2);
    }
    const look = readJsonSafe(lastLookFile(canvasDir, slug, id));
    const start = Date.parse(readJsonSafe(builderStartFile(canvasDir, slug, id))?.at ?? "") || 0;
    const goTime = Date.parse(readJsonSafe(path.join(canvasDir, "rounds", `explore-${slug}.go.json`))?.go?.at ?? "") || 0;
    const given = argOf("verdict");
    const verdict = given ?? (builderDoneProblem({ verdict: "pass", look, start, goTime }) ? "fail" : "pass");
    const problem = builderDoneProblem({ verdict, look, start, goTime });
    if (problem) {
      console.error(`explore-map: --builder-done ${id} --verdict ${verdict} refused: ${problem}`);
      process.exit(1);
    }
    const why = String(argOf("why") ?? "").trim() || null;
    const file = builderDoneFile(canvasDir, slug, id);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, `${JSON.stringify({ at: new Date().toISOString(), verdict, why, look: look?.at ?? null })}\n`);
    console.log(`BUILDER DONE (${id}: ${verdict === "pass" ? "LOOK PASS" : `LOOK FAIL${why ? `, ${why}` : ""}`}): the designer's wait has it. Send back your report now.`);
    process.exit(0);
  }
  /* All at once or in parts, for the one early question: the estimate from the page count and the directions, before any map. */
  if (has("estimate")) {
    const pages = Number(argOf("pages"));
    const directions = Number(argOf("directions") ?? 3);
    if (!Number.isInteger(pages) || pages < 1 || !Number.isInteger(directions) || directions < 1) {
      console.error("explore-map: --estimate needs --pages <the confirmed page count> and --directions <how many directions>");
      process.exit(2);
    }
    console.log(estimateText({ pages, directions }));
    {
      const shown = pagesShownText({ canvasDir, root });
      if (shown) console.log(`\n${shown}`);
    }
    /* What the opening question offered, so the go can hold the map to the pages it named and to the reviewer's pick. */
    try {
      mkdirSync(path.join(canvasDir, "rounds"), { recursive: true });
      writeFileSync(estimateRecordFile(canvasDir, slug), `${JSON.stringify({ at: new Date().toISOString(), pages, directions, asked: !roundsChoice({ pages, directions }).fits, pagesPerRound: roundsChoice({ pages, directions }).pagesPerRound ?? null })}\n`);
    } catch {}
    process.exit(0);
  }
  /* The canvas of another project the options are photographed on, for this run, in place of the map's `verdictsFrom`. */
  if (has("verdicts-from") !== has("verdicts-canvas")) {
    console.error("explore-map: --verdicts-from <the other project's root> and --verdicts-canvas <its canvas slug> go together");
    process.exit(2);
  }
  if (has("verdicts-from")) verdictsOverride = { project: path.resolve(String(argOf("verdicts-from") ?? "")), canvas: argOf("verdicts-canvas") };
  await (await import("../scripts/catch-up.mjs")).startOfRun({ who: "explore-map", root });
  /* What the project's platform can do and how its options are written (tool/platforms/index.mjs); today's for a Next app. */
  const adapter = await loadAdapter(root);
  const option = optionRecordOf(adapter);
  const idOf = (file) => optionIdOf(file, option);
  if (has("retire")) {
    /* The pages the picks live on, read before the map goes aside, for the command that declares the real screens. */
    const before = readMap(canvasDir, slug);
    const routes = before.error ? [] : [...new Set((before.map.questions ?? []).filter((one) => one.today?.route).map((one) => one.today.route.split("?")[0]))];
    const host = before.error ? null : hostLink(canvasDir, before.map);
    const result = retireExploration({ canvasDir, slug, removeCanvas: has("remove-canvas"), option });
    if (result.error) {
      console.error(`explore-map: ${result.error}`);
      process.exit(1);
    }
    const set = `${slug} retired: its options, map and generated panels are set aside in ${path.relative(root, result.aside)}, and the option registry no longer imports them.`;
    const notes =
      `Likes and dislikes leave with the retired frames; a note of the reviewer's on one, answered or not, makes the capture refuse ` +
      `until the reviewer approves it on the canvas (approving deletes it).` +
      (result.handedOver.length
        ? ` The capture moves the worked notes to the frames that show their fixes, where the reviewer approves them: ` +
          `${result.handedOver.map((one) => `${one.id} from ${one.frame} to ${one.to}`).join(", ")}.`
        : "");
    if (result.unjoined) {
      console.log(`${set} The ${slug} canvas keeps its own screens: the lines that added the exploration to it are gone. Next: ${toolCommand("round.mjs")} --canvas ${slug}. ${notes}`);
      for (const line of await staleAfterRetire({ root, canvasDir, slug })) console.log(line);
    }
    else if (result.removed) console.log(`${set} The ${slug} canvas went with it, with its pictures and comments, and left flows.ts. Next: capture the canvas the picks live on.`);
    else {
      if (result.redeclare) await firstDelivery({ canvasDir, slug });
      console.log(
        `${set} The canvas file that drew the exploration is set aside with it; the ${slug} canvas keeps its pictures and comments. ` +
          `Next, one command declares and captures the canvas of the real screens under the same name: ` +
          `${toolCommand("snap.mjs")} --canvas ${slug} --routes ${routes.length ? routes.join(",") : "<the pages the picks live on>"}. ` +
          `Never write that canvas by hand. Its screens arrive as a first delivery, none of them marked New. ${notes}`,
      );
    }
    if (host) console.log(leavesHostCanvas(slug, host, { retired: true }));
    process.exit(0);
  }
  /* A frame can leave a canvas whose explorations are written by hand, which has no question map. */
  if (has("remove-frame")) {
    const frames = String(argOf("remove-frame") ?? "").split(",").map((one) => one.trim()).filter(Boolean);
    /* Options built here and photographed on another project's canvas (the map's `verdictsFrom`): their frames are declared and
       their notes written there, so they leave there, from that project. */
    const here = readMap(canvasDir, slug);
    const host = here.error ? null : hostLink(canvasDir, here.map);
    if (host) {
      console.error(
        `explore-map: the ${slug} options are photographed, and the reviewer's notes on them written, on the ${host.canvas ?? "<its slug>"} canvas ` +
          `of ${host.root} (this map's verdictsFrom), so the frames leave from there: ` +
          `${toolCommand("explore-map.mjs")} --project ${host.root} --canvas ${host.canvas ?? "<its slug>"} --remove-frame ${frames.join(",") || "<frame>"}`,
      );
      process.exit(1);
    }
    const { declarationFor, loadDeclarations } = await import("./declarations.mjs");
    let picked;
    try {
      picked = declarationFor(await loadDeclarations(canvasDir), slug);
    } catch (error) {
      picked = { error: String(error?.message ?? error).split("\n")[0] };
    }
    const result = picked.error ? { error: picked.error } : await removeFrames({ canvasDir, slug, frames, declaration: picked.declaration });
    if (result.error) {
      console.error(`explore-map: ${result.error}`);
      process.exit(1);
    }
    console.log(`${frames.join(", ")} will leave the ${slug} canvas with ${frames.length === 1 ? "its" : "their"} notes, recorded in ${path.relative(root, result.file)}.`);
    const them = frames.length === 1 ? "it" : "them";
    if (result.notes.length === 0) console.log(`No note of the reviewer's sat on ${them}.`);
    else {
      console.log(
        `The reviewer's notes on ${them}: a note that asked for this removal is marked worked once the frame is out of the declaration, ` +
          `with ${toolCommand("drain.mjs")} --canvas ${slug} --ids <its id> --removed, which closes it with its frame: say in the chat which screen you removed. ` +
          `The others leave with ${them} at the next capture: tell the reviewer what happened to each.`,
      );
      for (const one of result.notes) console.log(`  ${one.id} on ${one.frame}: "${one.words}"`);
    }
    if (result.likes.length > 0) {
      console.log(`The reviewer's likes on ${them} leave with ${them}. Tell the reviewer about each:`);
      for (const one of result.likes) console.log(`  ${one.id}: a like on ${one.frame}${one.spent ? " (acted on in an earlier round)" : ""}`);
    }
    console.log(
      `Next: take ${frames.join(", ")} out of the declaration (the canvas file, or the option's state and the question map), then capture ` +
        `as usual (${toolCommand("round.mjs")} --canvas ${slug}, or ${toolCommand("snap.mjs")} --explore ${slug} for a question map). ` +
        `While a frame is still declared, its notes stay on it.`,
    );
    process.exit(0);
  }
  /* An existing canvas is joined only on the reviewer's yes: the question names it (--ask-join), the yes is recorded (--join). */
  if (has("ask-join") || has("join")) {
    const canvas = argOf("ask-join") ?? argOf("join");
    const project = has("join-project") ? path.resolve(root, String(argOf("join-project") ?? "")) : null;
    if (!canvas || !ID.test(canvas)) {
      console.error("explore-map: --ask-join <canvas> and --join <canvas> name the existing canvas, by its slug");
      process.exit(2);
    }
    if (has("ask-join")) {
      const file = recordJoinAsked({ canvasDir, canvas, from: slug, project });
      console.log(`Show this question to the reviewer in chat, word for word:\n\n${joinQuestion(canvas, project)}\n`);
      console.log(
        `Asked, recorded in ${path.relative(root, file)}. End your turn now and wait for the answer. Only on their yes run ` +
          `${toolCommand("explore-map.mjs")} --canvas ${slug} --join ${canvas}${project ? ` --join-project ${project}` : ""}; on anything else the exploration keeps its own canvas "${slug}".`,
      );
      process.exit(0);
    }
    const result = recordJoinApproved({ canvasDir, canvas, from: slug, project });
    if (result.problem) {
      console.error(`explore-map: ${result.problem}`);
      process.exit(1);
    }
    console.log(
      project
        ? `The reviewer's yes is recorded: the options may be declared on the ${canvas} canvas of ${project}, with "verdictsFrom": { "project": "${project}", "canvas": "${canvas}" } in this map.`
        : `The reviewer's yes is recorded: the exploration may go on the ${canvas} canvas. Its map is design-canvas/project/explore/${canvas}/map.json with "canvas": "${canvas}", ` +
            `then ${toolCommand("snap.mjs")} --explore ${canvas}. That canvas's own pictures stay as they are.`,
    );
    process.exit(0);
  }
  /* References come first: the one question shown to the reviewer, recorded as asked. Nothing is planned until pictures are kept. */
  if (has("ask-references")) {
    const file = recordAsked({ canvasDir, slug });
    console.log(`Show this question to the reviewer in chat, word for word:\n\n${REFERENCES_QUESTION}\n`);
    console.log(
      `Asked, recorded in ${path.relative(root, file)}. End your turn now and wait for the answer. With pictures or products, keep them ` +
        `(--start --references <folder>, or keep Mobbin's screens for the products they name in ${referencesFolder(slug)}) and build from them. ` +
        `Without reference pictures the exploration does not start.`,
    );
    process.exit(0);
  }
  if (has("no-references")) {
    console.error(`explore-map: ${NO_REFERENCES_REFUSAL(toolCommand("explore-map.mjs"), slug)}`);
    process.exit(1);
  }
  /* The first command of an exploration: its evidence folder, the reference pictures with one sheet per product, and the card. */
  if (has("start")) {
    recordClockStart({ canvasDir, slug });
    const evidence = path.join(canvasDir, "evidence", slug);
    mkdirSync(evidence, { recursive: true });
    const from = argOf("references");
    if (from) {
      const source = path.resolve(from);
      if (!existsSync(source) || !statSync(source).isDirectory()) {
        console.error(`explore-map: --references ${from}: no such folder`);
        process.exit(1);
      }
      const copied = copyReferences(source, path.join(evidence, "references"));
      console.log(`copied ${copied.length} file(s) into ${path.relative(root, path.join(evidence, "references"))}/`);
    }
    const pictures = referencePictures(path.join(evidence, "references"));
    if (pictures.length) {
      const { chromium } = await import("playwright");
      const sheets = await writeSheets(sheetGroups(pictures), { outDir: path.join(evidence, "sheets"), chromium });
      for (const file of sheets) console.log(`sheet ${path.relative(root, file)}`);
      console.log(`Open each sheet with the Read tool: every reference picture of one product, by screen.`);
    } else console.log(`no reference pictures yet in ${path.relative(root, path.join(evidence, "references"))}/<screen>/: keep them there (with notes.md), then run --start again for the sheets`);
    const known = readMap(canvasDir, slug);
    const kept = existsSync(directionsFile(canvasDir, slug)) ? readDirections(canvasDir, slug) : {};
    console.log(
      `\n${cardText({
        slug,
        stack: platformOf(root),
        map: known.error ? null : known.map,
        floor: DIRECTIONS_FLOOR,
        tool: (name) => toolCommand(name),
        optionText: lookOptionText({ label: "Items as a dense table", note: "Every item as one line of a dense table under a colored header", look: "ledger", states: ["default"] }),
        build: kept.build ?? null,
        impeccable: impeccableFolder(root),
      })}\n\n${scopeCardText()}`,
    );
    process.exit(0);
  }
  /* The prompt for the one research subagent that finds the fonts, icon sets and picture sets the directions choose from. */
  if (has("assets-brief")) {
    const product = String(argOf("assets-brief") ?? "").trim();
    if (!product || product.startsWith("--")) {
      console.error(`explore-map: --assets-brief "<one line: what the product is and who uses it>"`);
      process.exit(2);
    }
    const known = readMap(canvasDir, slug);
    const evidence = path.join(canvasDir, "evidence", slug);
    console.log(
      assetsBriefText({
        product,
        /* The products the reviewer named (--apps) are researched at once, before any of their pictures is kept. */
        products: [...new Set([...String(argOf("apps") ?? "").split(",").map((one) => one.trim()).filter((one) => one && !one.startsWith("--")), ...referenceProducts(path.join(evidence, "references"), path.join(evidence, "sheets"))])],
        device: deviceLine(known.error ? null : known.map, readSettingsSafe(canvasDir).settings),
        tool: (name) => toolCommand(name),
        project: path.dirname(canvasDir),
      }),
    );
    process.exit(0);
  }
  /* The shared base's contract, written from the card's own text, with the one section the session fills. */
  if (has("base")) {
    const file = baseFile(canvasDir, slug);
    const shown = path.relative(root, file);
    if (existsSync(file) && !holdsFill(readFileSync(file, "utf8")) && !has("force")) {
      console.error(`explore-map: ${shown} is already written and filled in: it is kept. Run --base --force to write it again from the card (its filled section is lost).`);
      process.exit(1);
    }
    const known = readMap(canvasDir, slug);
    const kept = existsSync(directionsFile(canvasDir, slug)) ? readDirections(canvasDir, slug) : {};
    const stack = platformOf(root);
    /* A component stack is looked at on its dev server, so its production build is not the build between looks (explore-look runs
       only the directions' "build" or the settings' "prepare"). */
    const plainStack = stack?.platform === "web" && stack?.stack?.kind === "plain";
    const build = readSettingsSafe(canvasDir).settings?.prepare ?? kept.build ?? (plainStack ? stack?.stack?.build?.cmd : null) ?? null;
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(
      file,
      baseText({
        slug,
        stack,
        pages: known.error ? [] : (known.map.questions ?? []).map((one) => one?.id).filter((id) => typeof id === "string"),
        directions: kept.directions ?? [],
        build: typeof build === "string" && build.trim() ? build.trim() : null,
        optionText: lookOptionText({ label: "Items as a dense table", note: "Every item as one line of a dense table under a colored header", look: "ledger", states: ["default"] }),
      }),
    );
    console.log(`wrote ${shown}. Fill its FILL section from inventory.md (the data and handlers a direction may call, each with what it returns or does) and delete the FILL line; --print refuses while it is there.`);
    process.exit(0);
  }
  const read = readMap(canvasDir, slug);
  if (read.error) {
    console.error(`explore-map: ${read.error}`);
    process.exit(1);
  }
  /* Builders start from the contract of the shared base, so it is written, and filled, before the plan is shown. */
  if (has("print") && !existsSync(baseFile(canvasDir, slug))) {
    console.error(
      `explore-map: ${path.relative(root, baseFile(canvasDir, slug))} does not exist yet. The contract of the shared base is written before the plan is shown, because builders start from it: ` +
        `run ${toolCommand("explore-map.mjs")} --canvas ${slug} --base, then fill its FILL section.`,
    );
    process.exit(1);
  }
  if ((has("print") || has("base-ready")) && existsSync(baseFile(canvasDir, slug)) && holdsFill(readFileSync(baseFile(canvasDir, slug), "utf8"))) {
    console.error(
      `explore-map: ${path.relative(root, baseFile(canvasDir, slug))} still holds a FILL line: write that section (the data and handlers a direction may call, each with what it returns or does, from inventory.md) and delete the line.`,
    );
    process.exit(1);
  }
  /* The groundwork's code is finished: the builders' explore-look.mjs waits for this record. */
  if (has("base-ready")) {
    if (!existsSync(baseFile(canvasDir, slug))) {
      console.error(`explore-map: ${path.relative(root, baseFile(canvasDir, slug))} does not exist yet: write the shared base's contract there before marking the base finished`);
      process.exit(1);
    }
    const file = recordBaseReady({ canvasDir, slug });
    console.log(`the shared base of ${slug} is marked finished (${path.relative(root, file)}): builders' explore-look runs go on from here.`);
    process.exit(0);
  }
  /* One plan per direction: each page's plan entries written from directions.json, checked as the map's own plans are, each
     refusal named by direction and page. The map is checked as always after it. */
  if (has("from-directions")) {
    const source = readDirections(canvasDir, slug);
    if (source.error) {
      console.error(`explore-map: ${source.error}`);
      process.exit(1);
    }
    /* The pages planned now: every page in scope at once; built in parts, the pages drawn so far (the main page before the go).
       Each page goes back where it was; a later page is planned and checked when --next-pages adds it. */
    const whole = wholeScope(read.map);
    const now = planScope(read.map);
    const nowIds = (now.questions ?? []).map((one) => one.id);
    const made = plansFromDirections(source.directions, whole, { slug, only: nowIds, root });
    const refuse = (lines) => {
      console.error(`explore-map: ${path.relative(root, directionsFile(canvasDir, slug))} cannot be written into the map yet, nothing was changed:\n${lines.map((one) => `  - ${one}`).join("\n")}`);
      process.exit(1);
    };
    if (made.problems.length) refuse(made.problems);
    if (made.pages.length === 0) refuse([`no direction plans a page of the map (${nowIds.join(", ")}): name each page under "pages" by its question id`]);
    const planned = mapWithPlans(whole, made.plans);
    const checked = planProblems({ ...planned, questions: planned.questions.filter((one) => nowIds.includes(one?.id)) }, { root, canvasDir, slug, option });
    if (checked.problems.length) refuse(byDirection(checked.problems, planned, made.directions));
    const drawn = new Set((read.map.questions ?? []).map((one) => one?.id));
    const laterPages = planned.questions.filter((one) => !drawn.has(one?.id));
    const { later: _, ...kept } = planned;
    const next = { ...kept, questions: planned.questions.filter((one) => drawn.has(one?.id)), ...(laterPages.length ? { later: laterPages } : {}) };
    writeFileSync(read.file, `${JSON.stringify(durableMap(next), null, 2)}\n`);
    read.map = next;
    console.log(
      `wrote ${made.directions.length * made.pages.length} plan(s) into ${path.relative(root, read.file)}: ${made.directions.length} direction(s) over ${made.pages.length} page(s) ` +
        `(${made.pages.join(", ")}). Change a plan in directions.json and run --from-directions again: the map's plans are written from it.`,
    );
    {
      const ahead = plannedLater(read.map).map((one) => one.id);
      if (ahead.length)
        console.log(
          `built in parts: the first part plans only ${nowIds.join(", ")}. ${ahead.join(", ")} are planned while the first part is built (their references, notes.md and pages in directions.json), ` +
            `and --next-pages checks each page when it adds it.`,
        );
    }
  }
  /* The go to the plan --print checked and printed, run right after it: no reply is awaited, since the plans reach the reviewer
     with the first round's result. It is held to the plan that was printed, so every plan check has run on it. */
  if (has("go")) {
    {
      const offered = readJsonSafe(estimateRecordFile(canvasDir, slug));
      const held = scopeOf(read.map).length;
      if (offered && Number.isInteger(offered.pages) && held < offered.pages) {
        console.error(`explore-map: the opening question named ${offered.pages} page(s) and the map holds ${held}: write every confirmed page into map.json, the main page first; when built in parts the first round draws only the main page and the rest follow by themselves. A page the reviewer dropped: run --estimate again with the new count.`);
        process.exit(1);
      }
      if (offered?.asked && held > 1 && read.map.rounds !== "parts" && read.map.rounds !== "all") {
        console.error(`explore-map: the reviewer was asked "in parts or everything at once": write their pick into map.json as "rounds": "parts" or "rounds": "all".`);
        process.exit(1);
      }
      /* The part size the question offered, when the map does not name one. */
      if (read.map.rounds === "parts" && !Number.isInteger(read.map.pagesPerRound) && Number.isInteger(offered?.pagesPerRound)) {
        read.map = { ...read.map, pagesPerRound: offered.pagesPerRound };
        writeFileSync(read.file, `${JSON.stringify(durableMap(read.map), null, 2)}\n`);
      }
    }
    /* On a React stack the go writes each direction a starter option file per page; their fonts are settled before the go is
       recorded, since a plan's font that is not saved, or characters no saved font draws, would stop every builder's first look. */
    const starter = startsOptions(platformOf(root)) && existsSync(directionsFile(canvasDir, slug)) ? await starterLooks({ root, directions: readDirections(canvasDir, slug).directions ?? [], slug }) : null;
    if (starter?.problems.length) {
      console.error(
        `explore-map: the go is not recorded yet: each line below would stop that direction's builder at its first look, so it is settled now, then run --go again:\n${starter.problems.map((one) => `  - ${one}`).join("\n")}`,
      );
      process.exit(1);
    }
    for (const line of starter?.notes ?? []) console.log(`note: ${line}`);
    const result = recordGo({ canvasDir, slug, map: planScope(read.map, { directions: existsSync(directionsFile(canvasDir, slug)) }), tool: toolCommand("explore-map.mjs") });
    if (result.problem) {
      console.error(`explore-map: ${result.problem}`);
      process.exit(1);
    }
    console.log(`the go is recorded for the ${slug} plan as it was checked and printed.`);
    {
      const clock = clockLine({ canvasDir, slug });
      if (clock) console.log(clock);
    }
    /* The option files follow from the directions alone, so they are written here rather than by hand. */
    const source = existsSync(directionsFile(canvasDir, slug)) ? readDirections(canvasDir, slug) : { error: "no directions file" };
    /* Directions over several pages: the first round draws the main page in every direction, the other pages follow round by round. */
    {
      const rounds = roundsOf(read.map);
      const pages = scopeOf(read.map).length;
      if (pages > 1 && read.map.rounds !== rounds) {
        read.map = { ...read.map, rounds };
        writeFileSync(read.file, `${JSON.stringify(durableMap(read.map), null, 2)}\n`);
      }
      const first = firstRoundOf(read.map, { directions: Boolean(source.directions) });
      if (first.staged) {
        writeFileSync(read.file, `${JSON.stringify(durableMap(first.map), null, 2)}\n`);
        read.map = first.map;
        const at = partOf(read.map);
        console.log(`built in parts: part 1 of ${at.of} draws the main page, ${first.main}, in every direction; ${first.later.join(", ")} follow in the parts after it, ${pagesPerRound(read.map)} at a time, each handed over when it is ready and named "part K of ${at.of}".`);
      } else if (pages > 1 && rounds === "all")
        console.log(`built at once: every confirmed page (${scopeOf(read.map).map((one) => one.id).join(", ")}) in every direction, before one hand-over (about ${estimateMinutes({ pages, directions: directionCount(read.map) })} min).`);
    }
    if (source.directions && starter) await writeStarters({ root, canvasDir, slug, map: read.map, directions: source.directions, looks: starter.looks });
    else if (source.directions) {
      const planned = optionFilePlan({ canvasDir, slug, map: read.map, directions: source.directions, option });
      if (planned.problem) console.log(`option files: ${planned.problem}.`);
      else {
        const done = writeOptionFiles(planned.files);
        for (const file of done.written) console.log(`wrote ${path.relative(root, file)}`);
        if (done.same.length) console.log(`${done.same.length} option file(s) already held the same text.`);
        for (const file of done.kept) console.log(`kept ${path.relative(root, file)}: it holds other text than the directions make, so it was not overwritten; delete it and run --go again to have it written`);
      }
    } else console.log(`option files: none written: ${source.error === "no directions file" ? `there is no ${path.relative(root, directionsFile(canvasDir, slug))}` : source.error}.`);
    const builderIds = builderPromptIds(source.directions, read.map);
    console.log(
      `Next, before anything else and without asking the reviewer: start one builder per direction now, ALL IN ONE MESSAGE (a fork of this session each, or an ordinary subagent where there is no fork type), each with exactly this one-line prompt (a fork already carries this session, so nothing else goes in it). Do not wait for the groundwork: each builder's look run waits for --base-ready itself.`,
    );
    for (const id of builderIds) console.log(`  ${builderPrompt({ id, slug, tool: toolCommand("explore-map.mjs") })}`);
    console.log(
      `If no groundwork fork ran before the print, write the groundwork's code yourself while they write, then ${toolCommand("explore-map.mjs")} --canvas ${slug} --base-ready.`,
    );
    console.log(
      `Then wait for them with ${toolCommand("explore-map.mjs")} --canvas ${slug} --wait-builders (never a loop of your own): it returns once every builder said done (each closes with --builder-done) or stopped without saying done; a LOOK FAIL along the way is the builder's own to fix. Each one that ended on LOOK FAIL or stopped is yours (fix its line, or write into the plan why an action is dropped, then send that builder back with a message whose first step is its --brief line, so its new start is recorded). After sending builders back for any reason, wait for every one you sent in ONE call: --wait-builders --direction <id>,<id> --since now, never two waits in a row.`,
    );
    {
      const ahead = (read.map.later ?? []).slice(0, pagesPerRound(read.map)).map((one) => one.id);
      if (ahead.length)
        console.log(
          `While they build, plan part 2: ${ahead.join(", ")}. For each page, its references (design-canvas/evidence/${slug}/references/<page>/ with notes.md, three screens of each direction's product), ` +
            `then its plan under each direction's "pages" in directions.json, with its references' "page", "kind" and "job". ${toolCommand("explore-map.mjs")} --canvas ${slug} --next-pages checks each page it adds and names what a page still lacks, ` +
            `so part 2 starts the moment this part is handed over. After each --next-pages, plan the part after it the same way while its builders build.`,
        );
    }
    process.exit(0);
  }
  /* The next pages of a big exploration, drawn in the next round with no new question: the plan and its go cover them already. */
  if (has("next-pages")) {
    const gate = goLine({ canvasDir, slug, map: read.map, option });
    if (gate) {
      console.error(`explore-map: ${gate}`);
      process.exit(1);
    }
    const step = nextPagesOf(read.map);
    if (step.added.length === 0) {
      console.log(`every confirmed page of ${slug} is drawn already: nothing to add.`);
      process.exit(0);
    }
    const source = existsSync(directionsFile(canvasDir, slug)) ? readDirections(canvasDir, slug) : { directions: null };
    if (source.error) {
      console.error(`explore-map: ${source.error}`);
      process.exit(1);
    }
    /* The added pages were planned while the part before was built: their plans are checked here, as the go checked the first part's. */
    const devices = await declaredDevices(canvasDir, slug);
    const checked = nextPagesPlan({ step, directions: source.directions, root, canvasDir, slug, option, devices, adapter });
    if (checked.problems.length) {
      console.error(
        `explore-map: ${step.added.join(", ")} cannot be added yet, nothing was changed. Write what each line names, then run --next-pages again:\n${checked.problems.map((one) => `  - ${one}`).join("\n")}`,
      );
      process.exit(1);
    }
    writeFileSync(read.file, `${JSON.stringify(durableMap(checked.map), null, 2)}\n`);
    read.map = checked.map;
    extendGo({ canvasDir, slug, map: { questions: read.map.questions.filter((one) => step.added.includes(one.id)) } });
    /* Each direction passed its look for the pages it had; the new pages are new work, so no direction counts as done. */
    const { passedFile } = await import("./design-skill-guard.mjs");
    if (existsSync(passedFile(canvasDir, slug))) writeFileSync(passedFile(canvasDir, slug), "{}\n");
    {
      const at = partOf(read.map);
      const part = at ? `part ${at.part} of ${at.of}: ` : "";
      console.log(`${part}added ${step.added.join(", ")} to the ${slug} exploration${read.map.later?.length ? `; ${read.map.later.map((one) => one.id).join(", ")} still follow` : "; every confirmed page is in it now"}.`);
    }
    const added = new Set(step.added);
    const addedMap = { ...read.map, questions: read.map.questions.filter((one) => added.has(one.id)) };
    if (source.directions && startsOptions(platformOf(root))) {
      const starter = await starterLooks({ root, directions: source.directions, slug });
      /* A direction whose font is not settled gets no starter: it would fail every save. Its line says what to save. */
      for (const line of starter.notes) console.log(`note: ${line}`);
      const unsettled = new Set(starter.problems.map((line) => line.split(":")[0]));
      for (const line of starter.problems) console.log(`no starter for ${line.split(":")[0]}: its builder writes these pages' option files itself, and its saves are refused until this is settled:${line.slice(line.indexOf(":") + 1)}`);
      await writeStarters({ root, canvasDir, slug, map: addedMap, directions: source.directions.filter((one) => !unsettled.has(one?.id)), looks: starter.looks });
    } else if (source.directions) {
      const planned = optionFilePlan({ canvasDir, slug, map: addedMap, directions: source.directions, option });
      if (!planned.problem) for (const file of writeOptionFiles(planned.files).written) console.log(`wrote ${path.relative(root, file)}`);
    }
    {
      const names = optionNamesOf(addedMap, (one) => optionFiles(canvasDir, slug, one.id, option).map((file) => idOf(file)));
      console.log(`\nThe plans of ${step.added.join(", ")}, for this part's hand-over:\n${mapText(addedMap, { devices, native: adapter.platform !== "web", names })}\n`);
    }
    console.log(`Next, before anything else: start one builder per direction now, ALL IN ONE MESSAGE, each with exactly this one-line prompt (its brief names the pages to build now):`);
    for (const id of builderPromptIds(source.directions, read.map)) console.log(`  ${builderPrompt({ id, slug, tool: toolCommand("explore-map.mjs") })}`);
    console.log(`Wait for the builders with ${toolCommand("explore-map.mjs")} --canvas ${slug} --wait-builders (never a loop of your own): it returns once every builder said done (each closes with --builder-done) or stopped without saying done; each one that ended on LOOK FAIL or stopped is yours. A builder sent back gets a message whose first step is its --brief line; then wait for every builder you sent in ONE call (--direction <id>,<id> --since now), never two waits in a row. When every builder passed, look at the new pages side by side and run ${toolCommand("snap.mjs")} --explore ${slug}.`);
    {
      const ahead = (read.map.later ?? []).slice(0, pagesPerRound(read.map)).map((one) => one.id);
      if (ahead.length)
        console.log(
          `While they build, plan the part after this one: ${ahead.join(", ")}, their references with notes.md, then their pages in directions.json, so it starts the moment this part is handed over.`,
        );
    }
    process.exit(0);
  }
  /* The whole prompt for the helper that builds one direction, once the go is recorded. */
  if (has("brief")) {
    const id = String(argOf("brief") ?? "").trim();
    const gate = goLine({ canvasDir, slug, map: read.map, option });
    if (gate) {
      console.error(`explore-map: ${gate}`);
      process.exit(1);
    }
    const source = existsSync(directionsFile(canvasDir, slug)) ? readDirections(canvasDir, slug) : { directions: null };
    const devices = await declaredDevices(canvasDir, slug);
    const fallback = read.map.viewport ?? (adapter.platform !== "web" ? { w: 402, h: 874 } : { w: 1440, h: 900 });
    const brief = briefText({
      root,
      canvasDir,
      slug,
      id,
      map: read.map,
      directions: source.directions ?? null,
      stack: platformOf(root),
      tool: (name) => toolCommand(name),
      viewportOf: (question) => questionViewport(question, devices) ?? fallback,
      optionIds: (question) => optionFiles(canvasDir, slug, question.id, option).map((file) => idOf(file)),
    });
    if (brief.problem) {
      console.error(`explore-map: ${brief.problem}`);
      process.exit(1);
    }
    /* The builder's start, for --wait-builders: only a done record (--builder-done) after it is this builder's result. */
    try {
      mkdirSync(path.dirname(builderStartFile(canvasDir, slug, id)), { recursive: true });
      writeFileSync(builderStartFile(canvasDir, slug, id), `${JSON.stringify({ at: new Date().toISOString() })}\n`);
    } catch {}
    console.log(brief.text);
    process.exit(0);
  }
  /* Per page, the built screen beside the reference pictures it was built after, for the builder to look at. */
  if (has("beside")) {
    const id = String(argOf("beside") ?? "").trim();
    const { besidePlan, writeBeside } = await import("./beside.mjs");
    const pages = besidePlan({ root, canvasDir, slug, id, map: read.map, optionIds: (question) => optionFiles(canvasDir, slug, question.id, option).map((file) => idOf(file)) });
    if (pages.length === 0) {
      console.error(`explore-map: no page of the ${slug} map plans the direction "${id}": name it by its option file's name`);
      process.exit(1);
    }
    const { chromium } = await import("playwright");
    const written = await writeBeside(pages, { chromium });
    for (const file of written) console.log(`wrote ${path.relative(root, file)}`);
    const missing = pages.flatMap((one) => one.missing);
    for (const line of missing) console.error(`explore-map: ${line}`);
    if (written.length) console.log(`Open each picture with the Read tool and fix where the built screen drifted from its reference, then photograph again and run --beside again.`);
    process.exit(missing.length ? 1 : 0);
  }
  /* After the round's sheets: what the agent saw on them, checked, and the round made ready when it holds. */
  if (has("seen")) {
    const state = readJsonOr(roundStateFile(canvasDir, slug), null);
    if (!state) {
      console.error(`explore-map: no round of ${slug} has written its sheets yet: run ${toolCommand("snap.mjs")} --explore ${slug} first`);
      process.exit(1);
    }
    const { problems } = seenProblems({ canvasDir, slug, state });
    if (problems.length) {
      console.error(`explore-map: what you saw is not written yet:\n${problems.map((one) => `  - ${one}`).join("\n")}`);
      console.log(`ROUND CAPTURED: look at ${state.sheets.join(", ")}, write ${path.relative(root, seenFile(canvasDir, slug))}, then run ${toolCommand("explore-map.mjs")} --canvas ${slug} --seen`);
      process.exit(3);
    }
    /* Only a published round reaches the reviewer's canvas: the round is published here, where it is finished, before its link
       and the mod's Open point at it. */
    if (state.passed) {
      const { passRound } = await import("./passed-state.mjs");
      for (const line of await passRound({ canvasDir, slugs: [slug] })) console.log(line);
    }
    acceptSeen({ canvasDir, slug, state, map: read.map });
    console.log(state.passed ? `ROUND READY FOR REVIEW (${state.options.length} option(s) looked at on their sheets; check: ${state.check})` : `ROUND FAIL (${state.check}): the round itself did not pass; fix its lines and run ${toolCommand("snap.mjs")} --explore ${slug}`);
    {
      const stage = state.passed ? stageLine(read.map, { tool: toolCommand("explore-map.mjs"), slug }) : null;
      if (stage) console.log(stage);
      /* The hand-over itself, ready to send: a session that only reads a rule to say it skips it. */
      const at = state.passed ? partOf(read.map) : null;
      if (at && at.of > 1) {
        const base = readJsonSafe(path.join(canvasDir, "rounds", "server.json"))?.url ?? null;
        const hash = readJsonSafe(roundLinkFile(canvasDir, slug))?.hash ?? null;
        const link = base ? canvasAt(base, slug, hash) : null;
        const later = Array.isArray(read.map?.later) ? read.map.later.map((one) => one?.title || one?.surface || one?.id).filter(Boolean) : [];
        const drawn = (Array.isArray(read.map?.newPages) && read.map.newPages.length ? read.map.newPages : (read.map.questions ?? []).map((one) => one.id))
          .map((id) => read.map.questions?.find((one) => one.id === id))
          .map((one) => one?.title || one?.surface || one?.id)
          .filter(Boolean);
        const next = later.length ? ` Part ${at.part + 1}, ${later.slice(0, pagesPerRound(read.map)).join(", ")}, is being built now.` : "";
        const line = `Part ${at.part} of ${at.of} is on the canvas: ${drawn.join(", ")}${link ? `, ${link}` : ""}.${next}`;
        console.log(`HAND-OVER, send it now as your message, word for word, then go on in the same turn: "${line}"`);
        writePendingHandOver({ canvasDir, slug, line, part: at.part, of: at.of });
      }
    }
    process.exit(state.passed ? 0 : 1);
  }
  /* One option's whole plan, for when the reviewer asks to see it: `<question>/<n>`, n its number or its option file's name. */
  if (has("plan")) {
    const [questionId, which] = String(argOf("plan") ?? "").split("/");
    const question = read.map.questions?.find((one) => one.id === questionId);
    const ids = question ? optionFiles(canvasDir, slug, question.id, option).map((file) => idOf(file)) : [];
    const at = /^\d+$/.test(which ?? "") ? Number(which) - 1 : ids.indexOf(which);
    const text = question && at >= 0 ? planText(question, at, { id: ids[at] }) : null;
    if (!text) {
      console.error(
        `explore-map: --plan <question>/<n> names an option of the ${slug} map by its number or its file's name ` +
          `(${(read.map.questions ?? []).map((one) => `${one.id}/1..${one.plan?.length ?? 0}`).join(", ")})`,
      );
      process.exit(1);
    }
    console.log(text);
    const direction = existsSync(directionsFile(canvasDir, slug)) ? (readDirections(canvasDir, slug).directions ?? []).find((one) => one?.id === (question.plan?.[at]?.option ?? ids[at])) : null;
    const lines = patternLines(direction, question.id);
    if (lines.length) console.log(`\n${lines.join("\n")}`);
    process.exit(0);
  }
  if (has("remove")) {
    const result = await removeQuestion({ canvasDir, slug, questionId: argOf("remove"), option, capabilities: adapter.capabilities });
    if (result.error) {
      console.error(`explore-map: ${result.error}`);
      process.exit(1);
    }
    console.log(`${argOf("remove")} left the ${slug} map: its files are set aside in ${path.relative(root, result.aside)}, and the option registry no longer imports them.`);
    if (result.notes.length === 0) console.log("No note of the reviewer's sat on its frames.");
    else {
      console.log(`The reviewer's notes on its frames leave with it at the next capture. Tell the reviewer what happened to each:`);
      for (const one of result.notes) console.log(`  ${one.id} on ${one.frame}: "${one.words}"`);
    }
    /* A like is a verdict, not a note, so nothing else would show that a liked option left. */
    if (result.likes.length > 0) {
      console.log(`The reviewer liked option(s) of this panel, and they leave with it. Tell the reviewer about each:`);
      for (const one of result.likes) console.log(`  ${one.id}: a like on ${one.frame}${one.spent ? " (acted on in an earlier round)" : ""}`);
    }
    /* The slot draws nothing once its question is gone; taking it out now would photograph every frame of that file again. */
    if (result.slot)
      console.log(
        `Its options were drawn through ${result.slot}. Those two design-canvas:local lines now draw the app's own element; ` +
          `take them out with the other slots when the exploration is done (--done lists them).`,
      );
    console.log(`Next: ${toolCommand("snap.mjs")} --explore ${slug}, which builds the canvas without it.`);
    process.exit(0);
  }
  if (has("done")) {
    const done = await doneSteps({ canvasDir, slug, map: read.map, option, capabilities: adapter.capabilities });
    if (done.error) {
      console.error(`explore-map: ${done.error}`);
      process.exit(1);
    }
    console.log(done.text);
    process.exit(0);
  }
  if (has("next-round")) {
    const stop = (line) => {
      console.error(`explore-map: ${line}`);
      process.exit(1);
    };
    const questionId = argOf("next-round");
    const question = read.map.questions?.find((one) => one.id === questionId);
    if (!question) stop(`--next-round <question> names a question of the ${slug} map (${(read.map.questions ?? []).map((one) => one.id).join(", ")})`);
    const count = Number(argOf("options"));
    if (!Number.isInteger(count) || count < 1) stop("--options <n> is how many options the panel has in the next round, the kept ones included: the reviewer's number when they named one");
    /* Options that each span several key screens (the same option ids in two or more questions) are drawn by option, and a verdict
       on an option's section is about that option on every page: one run takes the round of every question that shares them. */
    const filesOf = (one) => optionFiles(canvasDir, slug, one.id, option);
    const links = optionLinks(read.map.questions, (one) => filesOf(one).map((file) => idOf(file)));
    const targets = links.get(question.id).map((id) => read.map.questions.find((one) => one.id === id));
    const together = targets.length > 1;
    /* `--keep none`: the reviewer kept no option, and every one is set aside. */
    const keepNone = argOf("keep") === "none";
    const asked = keepNone ? [] : String(argOf("keep") ?? "").split(",").map((one) => one.trim()).filter(Boolean);
    /* `--from-chat "<why>"`: the reviewer said in the chat which options go, on a panel with no verdict (a section of one option has
       no verdict buttons). The agent's action, recorded with its reason beside the options it sets aside, never a verdict. */
    const fromChat = has("from-chat") ? String(argOf("from-chat") ?? "").replace(/\s+/g, " ").trim() : null;
    if (fromChat !== null && fromChat.split(" ").filter((word) => /[\p{L}\p{N}]/u.test(word)).length < 4)
      stop(`--from-chat "<why>" says, in at least 4 words of your own, what the reviewer decided in the chat about these options`);
    /* A panel's frames: every option's frame in every state. */
    const framesOf = (one, name) => [`${one.id}-${name}`, ...(one.states ?? []).map((state) => `${one.id}-${name}-${state.id}`)];
    /* Where a verdict on an option sits: its frames on every page it spans. */
    const verdictFrames = (name) => targets.filter((one) => filesOf(one).some((file) => idOf(file) === name)).flatMap((one) => framesOf(one, name));
    /* Through the canvas's own reader: a review file changed outside the canvas decides nothing. Read once, at the first verdict check. */
    const { commentPaths, integrityProblem, readCommentFile, updateCommentFile } = await import(pathToFileURL(coreFile("comment-file.mjs")).href);
    let comments = null;
    let fromHost = [];
    const reviewComments = async () => {
      if (comments) return comments;
      const review = await readCommentFile(commentPaths(canvasDir, slug));
      const changedOutside = integrityProblem(review, slug);
      if (changedOutside) stop(changedOutside);
      /* With the verdicts given on the linked canvas of another project (`verdictsFrom`), from its signed file. */
      const host = await hostVerdicts({ canvasDir, slug, map: read.map });
      if (host.error) stop(host.error);
      fromHost = host.verdicts;
      comments = [...(review.comments ?? []), ...fromHost];
      return comments;
    };
    /* Every question's round is checked before anything moves, so a refusal leaves every page as it was. */
    const plans = [];
    for (const target of targets) {
      const refuse = (line) => stop(together ? `${target.id}: ${line}` : line);
      const files = filesOf(target);
      const kept = files.filter((file) => asked.some((one) => idOf(file) === one || optionNumber(file) === one));
      if ((!keepNone && asked.length === 0) || kept.length !== asked.length)
        refuse(`--keep <ids> names the options the reviewer kept, by id or number, comma-separated (${files.map((file) => idOf(file)).join(", ")}), or is "none" when they kept none`);
      /* `--restore <id>`: an option set aside in an earlier round comes back, the newest round's copy, with its name. */
      const restored = [];
      /* A restored option's requirement plan comes back with it, from the plans its round set aside beside it. */
      const restoredPlans = new Map();
      for (const id of String(argOf("restore") ?? "").split(",").map((one) => one.trim()).filter(Boolean)) {
        const rounds = (existsSync(path.join(canvasDir, "rounds")) ? readdirSync(path.join(canvasDir, "rounds")) : [])
          .filter((name) => name.startsWith(`explore-${slug}-${target.id}-round`))
          .sort((a, b) => Number(b.split("round").pop()) - Number(a.split("round").pop()));
        const found = rounds
          .map((name) => {
            const hit = readdirSync(path.join(canvasDir, "rounds", name)).find((file) => (option.pattern ?? TODAY_OPTION.pattern).test(file) && (idOf(file) === id || optionNumber(file) === id));
            return hit ? path.join(canvasDir, "rounds", name, hit) : null;
          })
          .find((file) => file && existsSync(file));
        if (!found) refuse(`--restore ${id}: no option of that id or number in the rounds set aside for ${target.id} (design-canvas/rounds/explore-${slug}-${target.id}-round<n>/)`);
        if (existsSync(path.join(canvasDir, "project", "explore", slug, target.id, path.basename(found))))
          refuse(`--restore ${id}: ${path.basename(found)} is already in the panel`);
        restored.push(found);
        try {
          const aside = JSON.parse(readFileSync(path.join(path.dirname(found), "plans.json"), "utf8"));
          if (aside?.[idOf(found)]) restoredPlans.set(found, aside[idOf(found)]);
        } catch {
          /* Set aside before plans were kept: its plan is written again. */
        }
      }
      if (kept.length + restored.length > count) refuse(`--options ${count} is fewer than the ${kept.length + restored.length} option(s) kept and restored`);
      /* A like is the pick: on a panel the reviewer liked options in, the next round keeps exactly those and builds nothing beside
         them. More options or variations only when the reviewer asks for them (--asked-for-more). */
      /* One liked option and more asked for: the new options are other ways to do that one (`variationsOf`). */
      let variationsOf;
      {
        const comments = await reviewComments();
        const votedOn = (file, kind) => comments.some((one) => one.kind === kind && !one.consumedAt && verdictFrames(idOf(file)).includes(one.screenId));
        /* A verdict an earlier round already acted on is spent: it no longer decides this one. */
        const liked = files.filter((file) => votedOn(file, "like"));
        const ids = (list) => list.map((file) => idOf(file));
        /* Every option disliked: nothing on the panel is wanted, so the panel itself goes, not a new round of it. */
        const disliked = files.filter((file) => votedOn(file, "dislike"));
        if (liked.length === 0 && files.length > 0 && disliked.length === files.length)
          stop(
            together
              ? `every option of ${targets.map((one) => one.id).join(", ")} is disliked, so their sections go rather than getting another round: ` +
                  targets.map((one) => `${toolCommand("explore-map.mjs")} --canvas ${slug} --remove ${one.id}`).join(", then ")
              : `every option on this panel is disliked, so the panel goes rather than getting another round: ` +
                  `${toolCommand("explore-map.mjs")} --canvas ${slug} --remove ${target.id}`,
          );
        /* A verdict lets options go. With options liked, the others leave. With none liked and some disliked, the disliked ones
           leave and the rest stay, with no new options beside them unless the reviewer's comments ask (--asked-for-more). With no
           verdict at all (only comments, or nothing), nothing leaves, and the next round's options come in beside them. */
        const notDisliked = files.filter((file) => !disliked.includes(file));
        if (liked.length === 0 && disliked.length > 0) {
          if (!(kept.length === notDisliked.length && notDisliked.every((file) => kept.includes(file))))
            refuse(
              `the reviewer disliked ${ids(disliked).join(", ")} on this panel and liked none: the disliked options leave and the rest ` +
                `stay, so the next round keeps exactly ${ids(notDisliked).join(", ")} (--keep ${ids(notDisliked).join(",")})`,
            );
          if ((restored.length > 0 || count !== kept.length) && !has("asked-for-more"))
            refuse(
              `the reviewer disliked ${ids(disliked).join(", ")} on this panel: the rest stay as they are, with no new option beside ` +
                `them (--keep ${ids(notDisliked).join(",")} --options ${notDisliked.length}). Only when the reviewer's comments ask for ` +
                `new options, add --asked-for-more`,
            );
        }
        if (liked.length === 0 && disliked.length === 0 && kept.length !== files.length && fromChat === null)
          refuse(
            `no option on this panel is liked or disliked, so none leaves: keep them all (--keep ${ids(files).join(",") || "none"}) and ` +
              `add the new options beside them (--options ${files.length} or more). An option leaves on the reviewer's verdict: a like ` +
              `keeps the liked ones, a dislike sends that one away. When the reviewer said in the chat which go, keep what they kept ` +
              `and add --from-chat "<what they decided, in your words>"` +
              (hostLink(canvasDir, read.map)
                ? ""
                : `. When the reviewer judged these options on a canvas of another project that photographs them, name it once in the map: ` +
                  `"verdictsFrom": { "project": "<that project's root>", "canvas": "<that canvas's slug>" }`),
          );
        if (liked.length > 0 && !(liked.length === kept.length && liked.every((file) => kept.includes(file))))
          refuse(
            `the reviewer liked ${ids(liked).join(", ")} on this panel: a like is the pick, so the next round keeps exactly those ` +
              `(--keep ${ids(liked).join(",")}) and the others leave`,
          );
        const exact = liked.length > 0 && restored.length === 0 && count === liked.length;
        if (liked.length > 0 && !exact && !has("asked-for-more"))
          refuse(
            `the reviewer liked ${ids(liked).join(", ")} on this panel: a like is the pick, so the next round refines exactly those ` +
              `(--keep ${ids(liked).join(",")} --options ${liked.length}). Only when the reviewer asks for more options or variations, ` +
              `add --asked-for-more`,
          );
        if (liked.length === 1 && !exact && has("asked-for-more")) {
          const like = comments.find((one) => one.kind === "like" && !one.consumedAt && verdictFrames(idOf(liked[0])).includes(one.screenId));
          variationsOf = { option: `${target.id}/${idOf(liked[0])}`, by: like?.id ?? "like" };
        }
        /* A review comment never leaves with its option. A note on an option about to go stays until the reviewer approves what
           was done with it (approving deletes it), so the round waits for that. */
        const leaving = files.filter((file) => !kept.includes(file));
        const held = comments.filter((one) => (one.kind === undefined || one.kind === "note") && leaving.some((file) => framesOf(target, idOf(file)).includes(one.screenId)));
        if (held.length > 0)
          refuse(
            `the reviewer's comment(s) ${held.map((one) => one.id).join(", ")} sit on option(s) about to leave ` +
              `(${[...new Set(held.map((one) => one.screenId))].join(", ")}), and an option leaves only after the reviewer approves what was ` +
              `done with its comments. Work each one (on the option kept, when it asks for a change there), recapture, mark it done with ` +
              `${toolCommand("drain.mjs")} --canvas ${slug} --ids <id> --shown-on <the frame that shows it>, or answer a question with ` +
              `--answer-file; once the reviewer approves them on the canvas, run this again`,
          );
      }
      /* The round that was built, from the generated canvas; the map's own counter when none was. */
      let built = read.map.round ?? 1;
      try {
        built = JSON.parse(readFileSync(path.join(canvasDir, "generated", `explore-${slug}.json`), "utf8")).explorations?.find((one) => one.id === target.id)?.round ?? built;
      } catch {
        /* Never built: the map's counter. */
      }
      /* Each option's plan entry, by its file: by place while the map's plan is the built round's, else from the round's record. */
      const unchanged = Array.isArray(target.plan) && target.plan.length === files.length;
      let recorded = {};
      try {
        recorded = JSON.parse(readFileSync(planRecordFile(canvasDir, slug), "utf8"))?.[target.id] ?? {};
      } catch {
        /* No record: plans are taken by place. */
      }
      const entryOf = (file) => (unchanged ? target.plan[files.indexOf(file)] : recorded[idOf(file)]);
      /* A round that only keeps and restores options (a like's pick, nothing new): their plan entries are already written, so the
         panel's plan is those entries in the option files' number order, and no map edit comes first. */
      const onlyKept = count === kept.length + restored.length && unchanged && restored.every((file) => restoredPlans.has(file));
      const plan = onlyKept
        ? [...kept.map((file) => ({ file, entry: entryOf(file) })), ...restored.map((file) => ({ file, entry: restoredPlans.get(file) }))]
            .sort((a, b) => Number(optionNumber(a.file)) - Number(optionNumber(b.file)))
            .map((one) => one.entry)
        : target.plan;
      const dropped = files.filter((file) => !kept.includes(file));
      const droppedPlans = Object.fromEntries(dropped.map((file) => [idOf(file), entryOf(file)]).filter(([, entry]) => entry));
      plans.push({ target, files, kept, restored, variationsOf, plan, built, droppedPlans });
    }
    const built = Math.max(...plans.map((one) => one.built));
    const planOf = new Map(plans.map((one) => [one.target.id, one]));
    const next = {
      ...read.map,
      round: built + 1,
      /* `variationsOf` lasts one round: set by this round's ask, and gone from the next --next-round of the panel. */
      questions: read.map.questions.map((one) => {
        const planned = planOf.get(one.id);
        if (!planned) return one;
        const { variationsOf: earlier, ...rest } = one;
        void earlier;
        return { ...rest, options: count, plan: planned.plan, ...(planned.variationsOf ? { variationsOf: planned.variationsOf.option } : {}) };
      }),
    };
    const nextProblems = mapProblems(next, { root, slug, devices: await declaredDevices(canvasDir, slug), adapter });
    if (nextProblems.length)
      stop(
        `the map for the next round is not whole: write the round's "asked" (the reviewer's words for it) and its "plan" (${count} entries, ` +
          `in the option files' number order, kept ones in place, each new option with its whole requirement plan; a restored option's ` +
          `plan is in plans.json beside it under design-canvas/rounds/) into the map, then run this again:\n${nextProblems.map((one) => `  - ${one}`).join("\n")}`,
      );
    const moved = [];
    for (const { target, files, kept, restored, droppedPlans } of plans) {
      const aside = path.join(canvasDir, "rounds", `explore-${slug}-${target.id}-round${built}`);
      mkdirSync(aside, { recursive: true });
      const dropped = files.filter((file) => !kept.includes(file));
      for (const file of dropped) renameSync(file, path.join(aside, path.basename(file)));
      /* Their requirement plans go aside beside them, so --restore brings each option back with its plan. */
      if (Object.keys(droppedPlans).length) {
        let before = {};
        try {
          before = JSON.parse(readFileSync(path.join(aside, "plans.json"), "utf8")) ?? {};
        } catch {
          /* The first options set aside in this round. */
        }
        writeFileSync(path.join(aside, "plans.json"), `${JSON.stringify({ ...before, ...droppedPlans }, null, 2)}\n`);
      }
      /* The question's own shared files (its `inside.tsx`, anything an option imports beside it) go with them as copies, so an option
         set aside still compiles, and comes back whole with --restore. */
      const folder = path.join(canvasDir, "project", "explore", slug, target.id);
      if (dropped.length && existsSync(folder))
        for (const name of readdirSync(folder))
          if (!files.some((file) => path.basename(file) === name) && statSync(path.join(folder, name)).isFile()) copyFileSync(path.join(folder, name), path.join(aside, name));
      mkdirSync(folder, { recursive: true });
      for (const file of restored) renameSync(file, path.join(folder, path.basename(file)));
      /* An option set aside on the chat's words: the agent's action and its reason, beside the options it set aside. */
      if (fromChat !== null && dropped.length)
        writeFileSync(
          path.join(aside, "from-chat.json"),
          `${JSON.stringify({ by: "agent", at: new Date().toISOString(), reason: fromChat, kept: kept.map((file) => idOf(file)), setAside: dropped.map((file) => idOf(file)) }, null, 2)}\n`,
        );
      moved.push({ target, kept, restored, dropped, aside, planned: Object.keys(droppedPlans).length > 0 });
    }
    writeFileSync(read.file, `${JSON.stringify(durableMap(next), null, 2)}\n`);
    for (const one of plans) recordVariations(canvasDir, slug, one.target.id, one.variationsOf ?? null);
    writeOptionRegistry(canvasDir, { option });
    /* This round acted on the panels' likes and dislikes, so they are marked done: the Hand Off counts only what still needs work. */
    {
      const paths = commentPaths(canvasDir, slug);
      const panelFrames = new Set(plans.flatMap(({ target, files }) => files.flatMap((one) => framesOf(target, idOf(one)))));
      const named = targets.map((one) => one.id).join(", ");
      const at = new Date().toISOString();
      const spentIn = (file) => file.comments.filter((one) => (one.kind === "like" || one.kind === "dislike") && !one.consumedAt && panelFrames.has(one.screenId));
      await updateCommentFile(
        paths,
        (file) => (spentIn(file).length > 0 ? { ...file, comments: file.comments.map((one) => (spentIn(file).includes(one) ? { ...one, consumedAt: at } : one)) } : null),
        (file) => `round ${built + 1} of ${named} acted on ${spentIn(file).map((one) => one.id).join(", ")}`,
      );
      /* The other project's verdicts this round acted on are marked done in that canvas's own signed file, as a verdict here is,
         so its Hand Off stops counting them and no later round takes them again. */
      const actedThere = fromHost.filter((one) => (!one.consumedAt || one.spentHere) && panelFrames.has(one.screenId));
      if (actedThere.length > 0) {
        const link = hostLink(canvasDir, read.map);
        const hostPaths = commentPaths(path.join(link.root, "design-canvas"), link.canvas);
        const ids = new Set(actedThere.map((one) => one.id.slice(link.canvas.length + 1)));
        await updateCommentFile(
          hostPaths,
          (hostFile) => ({ ...hostFile, comments: hostFile.comments.map((one) => (ids.has(one.id) && !one.consumedAt ? { ...one, consumedAt: at } : one)) }),
          `round ${built + 1} of ${targets.map((one) => `${slug}/${one.id}`).join(", ")} acted on ${[...ids].join(", ")}`,
        );
      }
    }
    for (const { target, kept, restored, dropped, aside, planned } of moved)
      console.log(
        `round ${built + 1} of ${target.id}: kept ${[...kept, ...restored].map((file) => idOf(file)).join(", ") || "none"}; ` +
          `${dropped.length} set aside in ${path.relative(root, aside)}${planned ? ", their plans with them" : ""}. ` +
          `Next, and nothing else: ${kept.length ? "refine each kept option's plan in the map against the reviewer's comments on it, " : ""}` +
          `write ${count - kept.length} new option file(s) in ` +
          `design-canvas/project/explore/${slug}/${target.id}/, then ${toolCommand("snap.mjs")} --explore ${slug}.`,
      );
    if (together)
      console.log(
        `${targets.map((one) => one.id).join(", ")} share their options, so this round took each of them: a new option is the same ` +
          `option file name in each of their folders, one look across every page.`,
      );
    process.exit(0);
  }
  const devices = await declaredDevices(canvasDir, slug);
  /* The lines the map names, against what they held when it last passed: code moved by an edit is moved in the map first, so the
     checks below read the lines as they are now. */
  const lines = staleLineProblems({ root, canvasDir, slug, map: read.map });
  /* The plan is checked and shown over the pages planned now: every page in scope at once, the drawn pages in parts. */
  const whole = planScope(read.map, { directions: existsSync(directionsFile(canvasDir, slug)) });
  const problems = [
    ...mapProblems(whole, { root, slug, devices, adapter }),
    ...(await canvasProblems({ canvasDir, slug, map: read.map })),
    ...(await joinProblems({ canvasDir, slug, map: read.map })),
    ...(await variationsProblems({ canvasDir, slug, map: read.map })).problems,
  ];
  /* Each option's requirement plan, whole and thick enough to build from. */
  const plans = planProblems(whole, { root, canvasDir, slug, option });
  problems.push(...plans.problems);
  problems.push(...lines.problems);
  if (problems.length) {
    console.error(`explore-map: the map for ${slug} is not whole yet:\n${problems.map((one) => `  - ${one}`).join("\n")}`);
    process.exit(1);
  }
  recordLines({ root, canvasDir, slug, map: read.map });
  for (const note of [...plans.notes, ...lines.notes, ...(await joinNotes({ canvasDir, slug, map: read.map }))]) console.log(`note: ${note}`);
  /* What a direction is here, said in design words for the reviewer before anything is built (direction-kind.mjs). */
  console.log(`directions: ${directionKind({ map: read.map, root }).line}`);
  if (has("print")) {
    const names = optionNamesOf(whole, (one) => optionFiles(canvasDir, slug, one.id, option).map((file) => idOf(file)));
    console.log(`${mapText(whole, { devices, native: adapter.platform !== "web", names })}\n\n${measuredLine(canvasDir, slug)}`);
    {
      const ahead = plannedLater(read.map, { directions: existsSync(directionsFile(canvasDir, slug)) }).map((one) => one.id);
      if (ahead.length) console.log(`\nBuilt in parts, this plan covers ${(whole.questions ?? []).map((one) => one.id).join(", ")}; ${ahead.join(", ")} are planned while it is built, and each part's hand-over carries its pages' plans.`);
    }
    /* Printed: kept with what it held, so the go is given to this checked plan and nothing else is built. */
    recordPrinted({ canvasDir, slug, map: whole });
    console.log(
      `\nKeep this text for the hand-over: the directions reach the reviewer with the first round's result, never before it, and nothing is asked. ` +
        `Now, in the same turn, record the go with ${toolCommand("explore-map.mjs")} --canvas ${slug} --go and start the builders it names.`,
    );
    const clock = clockLine({ canvasDir, slug });
    if (clock) console.log(clock);
  }
  else {
    console.log(
      `the map for ${slug} is whole: ${read.map.questions.length} question(s). Print it (--print), record the go at once (--go), then ` +
        `write the option files (design-canvas/project/explore/${slug}/<question>/${(option.file ?? TODAY_OPTION.file)("<n>", "<name>")}), then ${toolCommand("snap.mjs")} --explore ${slug}.`,
    );
    /* The slots the round will refuse, with the exact lines to write, said now rather than after a build. */
    const slots = slotProblems({ root, slug, questions: (read.map.questions ?? []).filter((one) => slottedIn(one, adapter)), kind: slotKindOf(adapter) });
    if (slots.length) console.log(`\nbefore the round, the slots:\n${slots.map((one) => `  - ${one}`).join("\n")}`);
  }
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
