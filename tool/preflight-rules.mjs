/**
 * design-canvas — the preflight's rules, as pure functions over the declaration a dump produced, so they run in
 * milliseconds and are tested without a browser. `preflight.mjs` reads the file, calls these, and prints.
 *
 * Everything here is knowable from the declaration, the shipped copy and the source, so it is decided before a browser
 * exists rather than after a capture and an oracle run.
 *
 * What it does not decide: whether a claim is true of a page (that is the capture, and `--live`), and whether the design is
 * good (that is a person).
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";

import { filesReachedFrom, IMPORT_RE, otherReferences, readsImports, resolveSpecifier, stackFacts } from "./closure.mjs";
import { surfaceKind } from "./components.mjs";
import { globalInputs, provenNow } from "./live-pass.mjs";
import { PINS_FILE, pinImports, pinnedState, STATES_FILE } from "./pin-stamp.mjs";
import { staleFrames } from "./recapture.mjs";
import { answerMissing, findOperations, operationNamed } from "./graphql-fields.mjs";
import { networkKey, networkSignature, parseNetwork } from "./network.mjs";
import { stripComments } from "./component-exports.mjs";
import { describeSteps, parseSteps } from "./steps.mjs";
import { claimsNothing, dataStateOf } from "./data-states.mjs";

/* ------------------------------------------------------------------ the declaration */

/**
 * The five rules the frames obey:
 *   1. No two frames are the same picture (same device, address, steps and network rules), and no screen id is declared twice.
 *   2. `under` goes one level: a step sits under an option of its own panel, never under another step.
 *   3. A section id is never a screen id: flows, explorations and declared kinds share the id space the tools resolve in.
 *   4. An arrow stays in its flow: both ends are screens of the flow that draws it.
 *   5. A variants screen is named by its frames: nothing points at the id that was expanded away (an arrow, `under`, `redesigns`).
 */
export function lintDeclaration(decl) {
  return lintDeclarationRules(decl);
}

/**
 * Was this exploration frame built from a question map? This canvas's own map draws it on an option page of this canvas, or
 * inside today's screen with the option named for its slot (`?explore=<slug>/...`). A frame taken from another app the
 * settings list (`app`, `apps`) at an option page address was built by the map of the project that serves it.
 */
export function builtFromMap(screen, slug, apps = {}) {
  const url = typeof screen?.url === "string" ? screen.url : typeof screen?.route === "string" ? screen.route : "";
  if (screen?.app) return Object.hasOwn(apps ?? {}, screen.app) && /\/design-canvas\/explore\//.test(url.split(/[?#]/)[0]);
  return url.includes(`/design-canvas/explore/${slug}/`) || new RegExp(`[?&]explore=${slug}/`).test(url);
}

/** A step list as a key: every field of every step, in a fixed key order. */
function stepsKey(steps) {
  return JSON.stringify((steps ?? []).map((step) => Object.fromEntries(Object.entries(step ?? {}).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))));
}

function lintDeclarationRules(decl) {
  const problems = [];
  const screens = decl.screens ?? [];
  /* Retired fields, here so an upgrade's install lists them before anything else runs: an older declaration's hung frame
     would otherwise draw as a numbered option without a word. */
  for (const screen of screens)
    for (const field of ["suggests", "reference"])
      if (screen[field] !== undefined)
        problems.push(`${screen.id}: uses \`${field}\`, which is gone: make it an option of its panel, or say it in a sticky note`);
  /* The variants screens the dump already expanded, by the id they were declared under: `{ filter: ["filter-a", "filter-b"] }`. */
  const variantBases = new Map();
  for (const screen of screens) if (screen.variantOf) variantBases.set(screen.variantOf, [...(variantBases.get(screen.variantOf) ?? []), screen.id]);

  /* 1. Duplicate pictures, and duplicate ids. */
  const byPicture = new Map();
  const byId = new Map();
  /* The frame a deliberate repeat shows again, followed through repeats of repeats: two frames that show the same original are
     one picture on purpose, whichever of the three comes first. */
  const repeatsOf = new Map();
  for (const screen of screens) if (typeof screen.repeats === "string" && !repeatsOf.has(screen.id)) repeatsOf.set(screen.id, screen.repeats);
  const originalOf = (id) => {
    const seen = new Set([id]);
    let at = id;
    while (repeatsOf.has(at) && !seen.has(repeatsOf.get(at))) seen.add((at = repeatsOf.get(at)));
    return at;
  };
  for (const screen of screens) {
    if (byId.has(screen.id))
      problems.push(
        `screen id "${screen.id}" is declared twice: an id names one frame, and a comment is pinned by it` +
          (screen.variantOf ? ` (it is the frame "${screen.variant}" of the variants screen "${screen.variantOf}": rename one of them)` : ""),
      );
    byId.set(screen.id, screen);
    if (!screen.url) continue;
    const pressed = screen.steps?.length ? ` after ${describeSteps(screen.steps)}` : "";
    /* What the page's data does is part of the picture: a loading, an empty and a failed list share their route, and a list answered
       with nothing and one answered with a row are two pictures of one rule, which the key tells apart by what each says. */
    const data = networkSignature(screen.network);
    const answered = data ? ` with ${data}` : "";
    /* A frame's own size is part of the picture too: the same page at 1024 and at 768 wide lays out differently, and a foldable's
       page folded and unfolded is two pictures. */
    const size = `${screen.viewport ? ` at ${screen.viewport.w}x${screen.viewport.h}` : ""}${screen.fold ? ` ${screen.fold}` : ""}`;
    /* A frame taken from another app (today's, `app`) is another picture of the same address. */
    /* The steps by everything that picks the element (`nth`, `within`, `role`), not by their one-line description. */
    const key = `${screen.app ? `[${screen.app}] ` : ""}${screen.device ?? "desktop"}${size} ${screen.url} ${stepsKey(screen.steps)} ${networkKey(screen.network)}`;
    const seen = byPicture.get(key);
    if (seen && originalOf(screen.id) !== originalOf(seen))
      problems.push(`${screen.id} and ${seen} are both ${screen.url}${size}${pressed}${answered}, so they are one picture twice`);
    else if (!seen) byPicture.set(key, screen.id);
  }
  /* A frame shown again on purpose names a frame that exists, and not itself. */
  for (const screen of screens)
    if (typeof screen.repeats === "string" && (screen.repeats === screen.id || (!byId.has(screen.repeats) && !variantBases.has(screen.repeats))))
      problems.push(`${screen.id}: repeats "${screen.repeats}", which is ${screen.repeats === screen.id ? "itself" : "not a screen this canvas declares"}`);

  /* 2. `under`, one level. */
  for (const exploration of decl.explorations ?? []) {
    const inPanel = new Map((exploration.screens ?? []).map((screen) => [screen.id, screen]));
    for (const screen of exploration.screens ?? []) {
      if (!screen.under) continue;
      const parent = inPanel.get(screen.under);
      if (!parent) {
        problems.push(`exploration ${exploration.id}: "${screen.id}" sits under "${screen.under}", which is not a frame of that panel`);
        continue;
      }
      if (parent.under)
        problems.push(
          `exploration ${exploration.id}: "${screen.id}" sits under "${screen.under}", which itself sits under "${parent.under}": ` +
            `\`under\` goes one level, so put "${screen.id}" under "${rootOption(inPanel, screen.under)}" (the frames nested deeper draw nowhere)`,
        );
    }
  }

  /* 3. Section ids against screen ids. */
  const sections = [
    ...(decl.groups ?? []).map((one) => ["flow", one.id]),
    ...(decl.explorations ?? []).map((one) => ["exploration", one.id]),
    ...(decl.kinds ?? []).map((one) => ["section", one.id]),
  ];
  for (const [kind, id] of sections)
    if (byId.has(id)) problems.push(`the ${kind} id "${id}" is also a screen id: ids are resolved across flows, explorations and screens, so rename one of them`);
  /* Two groups under one id draw as one on the canvas, which keeps the frames of the view it left behind on a switch. */
  const groupIds = new Set();
  for (const [kind, id] of sections.filter(([kind]) => kind !== "section")) {
    if (groupIds.has(id)) problems.push(`the ${kind} id "${id}" is declared twice: each flow and exploration needs its own id`);
    groupIds.add(id);
  }

  /* 4. Arrows across groups, and arrows to nothing. */
  for (const group of decl.groups ?? []) {
    for (const edge of group.edges ?? []) {
      const where = `flow "${group.id}": edge ${edge.from} → ${edge.to}`;
      for (const end of [edge.from, edge.to]) {
        const screen = byId.get(end);
        if (!screen && variantBases.has(end)) continue;
        if (!screen) problems.push(`${where} names "${end}", which is no screen on this canvas`);
        else if (screen.flowId !== group.id)
          problems.push(`${where} crosses groups: "${end}" belongs to "${screen.flowId}", and an arrow is drawn inside one flow (the canvas cannot draw it across sections)`);
      }
    }
  }

  /* 5. Nothing points at a variants screen's own id: it is gone, and its frames are what exist. */
  if (variantBases.size > 0) {
    const says = (base) => {
      const frames = variantBases.get(base);
      return `"${base}", which declares variants and so is no frame itself: name one of its frames (${frames.slice(0, 4).join(", ")}${frames.length > 4 ? ", ..." : ""})`;
    };
    const check = (where, ref) => {
      if (typeof ref === "string" && variantBases.has(ref) && !byId.has(ref)) problems.push(`${where} names ${says(ref)}`);
    };
    for (const group of decl.groups ?? [])
      for (const edge of group.edges ?? []) {
        check(`flow "${group.id}": edge ${edge.from} → ${edge.to}`, edge.from);
        check(`flow "${group.id}": edge ${edge.from} → ${edge.to}`, edge.to);
      }
    for (const exploration of decl.explorations ?? []) check(`exploration ${exploration.id}: original`, exploration.original);
    for (const screen of screens)
      for (const field of ["under", "redesigns", "twin", "repeats"]) check(`${screen.id}: ${field}`, screen[field]);
  }
  return problems;
}

/**
 * No two frames of a canvas look the same. Each frame stands for one state, so two frames with one picture show one state
 * twice: the step that should have made the difference did nothing, or the state was never reached, and every claim still
 * passes because both pages hold the same words. `groups` is what `sameLookGroups` (`visual-delta.mjs`) found, `screens` the
 * served declaration's list. Two variants of one screen are left to `variantPictureProblems`, which names the parameter, and a
 * frame that names the one it shows again (`repeats`) is that frame, on purpose.
 */
export function sameLookProblems(groups, screens) {
  const byId = new Map((screens ?? []).map((screen) => [screen.id, screen]));
  const problems = [];
  for (const ids of groups ?? []) {
    const set = new Set(ids);
    const counted = new Set();
    const kept = [];
    for (const id of ids) {
      const screen = byId.get(id);
      if (screen?.repeats && set.has(screen.repeats)) continue;
      const key = screen?.variantOf ? `variants:${screen.variantOf}` : id;
      if (counted.has(key)) continue;
      counted.add(key);
      kept.push(id);
    }
    if (kept.length > 1)
      problems.push(
        `${kept.join(", ")} look the same: ${kept.length} frames show one picture, so they are one state. Keep one, or reach the ` +
          `state each label names; a frame shown again on purpose names the frame it repeats with \`repeats\``,
      );
  }
  return problems;
}

/**
 * The variants of one component must look different, checked against the pictures the capture took. A variants screen expands
 * into frames that differ only in `?variant=`, so if the app's route ignores the parameter, or reads it under another name, every
 * frame comes out the same picture and all of the usual checks pass: the address differs, the claims are met, the capture is
 * stable. Two frames of one variants screen with the same picture hash are that failure, named with the parameter to look at.
 * `screens` is the served declaration's list, `shots` the manifest's.
 */
export function variantPictureProblems(screens, shots) {
  /* "a", "a and b", "a, b and c". */
  const named = (names) => (names.length < 3 ? names.join(" and ") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);
  const shotOf = new Map((shots ?? []).map((shot) => [shot.screenId, shot]));
  const byBase = new Map();
  for (const screen of screens ?? []) {
    if (!screen.variantOf || !shotOf.get(screen.id)?.hash) continue;
    byBase.set(screen.variantOf, [...(byBase.get(screen.variantOf) ?? []), screen]);
  }
  const problems = [];
  for (const [base, frames] of byBase) {
    const byHash = new Map();
    for (const frame of frames) byHash.set(shotOf.get(frame.id).hash, [...(byHash.get(shotOf.get(frame.id).hash) ?? []), frame]);
    for (const same of byHash.values())
      if (same.length > 1)
        problems.push(
          `the variants ${named(same.map((one) => `"${one.variant}"`))} of "${base}" were captured as the same picture: the page at ${same[0].url.split("?")[0]} ` +
            `does not show the variant that ?variant= names (it is ignored, or read under another name), so the frames compare nothing`,
        );
  }
  return problems;
}

/* ------------------------------------------------------------------ the switch to today's screen */

/**
 * Whether an exploration shows today's design (an `original`, or a frame with a switch to today's screen): only a question that
 * compares does, and only then do the rules on today's frames hold.
 */
export const comparesToday = (exploration) => Boolean(exploration?.original) || (exploration?.screens ?? []).some((screen) => typeof screen.redesigns === "string");

/** The views of Grouped Screens and User Flows: a frame there may name a frame of a reference flow (today's app) it redesigns. */
const PERMANENT_VIEWS = new Set(["flow", "kinds", "flowOnly"]);

/** Each frame's declared `redesigns`, by id: a screen id, or null. A frame that says nothing is left out. */
function declaredToday(explorations, screens) {
  const links = new Map();
  for (const exploration of explorations ?? [])
    for (const screen of exploration.screens ?? []) if (screen.redesigns !== undefined) links.set(screen.id, screen.redesigns);
  for (const screen of screens ?? []) if (PERMANENT_VIEWS.has(screen.view) && screen.redesigns !== undefined) links.set(screen.id, screen.redesigns);
  return links;
}

/**
 * The link each frame gives up on purpose, by id: `dropsOriginal`, declared beside `redesigns: null`, names the original the frame
 * was linked to by mistake. Read from the exploration's frames and from the declaration's list, which carries every frame's fields.
 */
function droppedToday(explorations, screens) {
  const drops = new Map();
  for (const screen of [...(explorations ?? []).flatMap((one) => one.screens ?? []), ...(screens ?? [])])
    if (screen.redesigns === null && typeof screen.dropsOriginal === "string") drops.set(screen.id, screen.dropsOriginal);
  return drops;
}

/** The refusal's way out for a frame that declares null: naming the link it gives up keeps its id, and so its comments. */
const dropAdvice = (had) =>
  `. If that link was wrong (the original app has nothing like this frame), keep redesigns: null and add dropsOriginal: "${had}" to this frame: ` +
  `it keeps its id, so its notes, likes and marks stay`;

/**
 * What the manifest remembers about each frame's switch: the last screen of today's app it flipped to. Written by the capture onto
 * every exploration frame's entry, and onto every frame of Grouped Screens and User Flows that names one (`screens`, the
 * declaration's list with `view`), and kept when the declaration later says null or nothing, so a link that existed is not lost
 * by a regenerated declaration or a rewritten round. A frame that replaces a removed one (`successors`) takes over the removed
 * frame's link. The one way to forget a link is to name it: `redesigns: null` with `dropsOriginal` equal to the link it would keep
 * (its own, or the one it would take over). Returns the shots with `today` set where there is one.
 */
export function recordToday({ shots, previous, explorations, successors, screens = [] }) {
  const links = declaredToday(explorations, screens);
  const drops = droppedToday(explorations, screens);
  const before = new Map((previous ?? []).map((shot) => [shot.screenId, shot.today]));
  const inherited = new Map();
  for (const [gone, next] of Object.entries(successors ?? {})) if (next && before.get(gone)) inherited.set(next, before.get(gone));
  const frames = new Set([
    ...(explorations ?? []).flatMap((one) => (one.screens ?? []).map((screen) => screen.id)),
    ...(screens ?? []).filter((screen) => PERMANENT_VIEWS.has(screen.view)).map((screen) => screen.id),
  ]);
  return (shots ?? []).map((shot) => {
    if (!frames.has(shot.screenId)) return shot;
    const declared = links.get(shot.screenId);
    const today = typeof declared === "string" ? declared : before.get(shot.screenId) || inherited.get(shot.screenId);
    if (today && typeof declared !== "string" && drops.get(shot.screenId) === today) {
      const { today: _dropped, ...rest } = shot;
      return rest;
    }
    return today ? { ...shot, today } : shot;
  });
}

/**
 * Every exploration frame says which of today's screens it redesigns, and never drops it again.
 *
 * `redesigns` is a screen the permanent views draw, in the same state as the frame, or null when today's app has nothing like it.
 * A wrong null would quietly remove the switch, so there are two refusals and one report:
 *   - a frame that says nothing, or names a screen that is not one of today's;
 *   - a frame that flipped to today's screen when it was last captured (`today` in the manifest) and now declares null or nothing,
 *     unless it declares null and names that very link in `dropsOriginal` (a link set by mistake, given up on purpose);
 *   - and, every run, the list of frames that declare null (their switch shows that there is no original version), so a wrong null is
 *     seen the day it is written.
 * `screens` is the declaration's list (with `view`), `shots` the manifest's. Returns `{ problems, without }`. The frames of
 * Grouped Screens and User Flows are held by `plainTodayProblems`.
 *
 * Only on an exploration that compares with today's design (`comparesToday`), and never on a real screen shown around the options
 * (`context`), which redesigns nothing.
 */
export function todaySwitchProblems({ explorations, screens, shots }) {
  const problems = [];
  const without = [];
  const kind = new Map((screens ?? []).map((screen) => [screen.id, screen.view]));
  const context = new Set((screens ?? []).filter((screen) => screen.context).map((screen) => screen.id));
  const remembered = new Map((shots ?? []).filter((shot) => shot.today).map((shot) => [shot.screenId, shot.today]));
  const drops = droppedToday(explorations, screens);
  for (const exploration of explorations ?? []) {
    if (!comparesToday(exploration)) continue;
    for (const screen of exploration.screens ?? []) {
      if (context.has(screen.id) || screen.context) continue;
      const where = `exploration ${exploration.id}: "${screen.id}"`;
      const had = remembered.get(screen.id);
      if (typeof screen.redesigns !== "string" && had && drops.get(screen.id) !== had) {
        const nulled = screen.redesigns === null;
        problems.push(
          `${where} switched to the original "${had}" when it was last captured and now declares ${nulled ? "redesigns: null" : "no redesigns"}: ` +
            `put redesigns: "${had}" back, or name the original screen of the same state${nulled ? dropAdvice(had) : ""}`,
        );
        continue;
      }
      if (screen.redesigns === undefined) {
        problems.push(`${where} does not say what it redesigns: name the original screen of the same state, or null when the original app has nothing like it`);
        continue;
      }
      /* Every null frame is listed: none of them draws a switch. */
      if (screen.redesigns === null) {
        without.push(screen.id);
        continue;
      }
      if (!kind.has(screen.redesigns)) problems.push(`${where} redesigns "${screen.redesigns}", which is not a screen this canvas declares`);
      else if (kind.get(screen.redesigns) === "exploration")
        problems.push(`${where} redesigns "${screen.redesigns}", an exploration frame: the original screen comes from the permanent views`);
    }
  }
  return { problems, without };
}

/**
 * The switch on a frame of Grouped Screens and User Flows: `redesigns` names a frame of a reference flow (the original app, drawn
 * in no view), `null` records that the original app has nothing like it, and absent says nothing; both of the last show the
 * switch that shows there is no original version. `remembered` is the manifest's links by frame id.
 *   - a frame naming an id that is no frame of a reference flow is refused;
 *   - a frame that flipped to an original frame when it was last captured, and now declares null or nothing while that original
 *     frame is still declared, is refused with the id to put back, unless it declares null and names that very link in
 *     `dropsOriginal` (a link set by mistake, given up on purpose);
 *   - and two notes: the frames that declare null (`without`), and the original frames nothing names (`unnamed`), captured for no
 *     frame's switch.
 */
export function plainTodayProblems({ explorations, screens, remembered = new Map() }) {
  const problems = [];
  const without = [];
  const kind = new Map((screens ?? []).map((screen) => [screen.id, screen.view]));
  const named = new Set();
  const drops = droppedToday([], screens);
  for (const exploration of explorations ?? []) {
    if (exploration.original) named.add(exploration.original);
    for (const screen of exploration.screens ?? []) if (typeof screen.redesigns === "string") named.add(screen.redesigns);
  }
  for (const screen of screens ?? []) {
    if (!PERMANENT_VIEWS.has(screen.view)) continue;
    const had = remembered.get(screen.id);
    if (typeof screen.redesigns === "string") named.add(screen.redesigns);
    if (typeof screen.redesigns !== "string" && had && kind.get(had) === "reference" && drops.get(screen.id) !== had) {
      problems.push(
        `"${screen.id}" switched to the original "${had}" when it was last captured and now declares ${screen.redesigns === null ? "redesigns: null" : "no redesigns"}: ` +
          `put redesigns: "${had}" back, or name the original frame of the same state${screen.redesigns === null ? dropAdvice(had) : ""}`,
      );
      continue;
    }
    if (screen.redesigns === null) without.push(screen.id);
    if (typeof screen.redesigns !== "string") continue;
    if (!kind.has(screen.redesigns))
      problems.push(`"${screen.id}" redesigns "${screen.redesigns}", which is no original frame of this canvas: name a frame of a reference flow (a flow with reference: true), or null when the original app has nothing like it`);
    else if (kind.get(screen.redesigns) !== "reference")
      problems.push(`"${screen.id}" redesigns "${screen.redesigns}", a frame the canvas draws itself: the original frame comes from a reference flow (reference: true), drawn in no view`);
  }
  const unnamed = (screens ?? []).filter((screen) => screen.view === "reference" && !named.has(screen.id)).map((screen) => screen.id);
  return { problems, without, unnamed };
}

/**
 * A redesign's canvas gives every redesigned frame its original by default, so no frame of it shows "No original version" where
 * an original belongs. A canvas is a redesign's once it holds an original for Grouped Screens and User Flows: a frame there names
 * one (`redesigns: "<id>"`), or a reference flow holds a frame no exploration compares with (an exploration's own before, named by
 * its `original` or its frames' `redesigns`, does not count). On such a canvas every frame of those views, an explanation frame
 * excepted, says what it redesigns: an original frame's id, or null for a screen the original app has nothing like. The frames
 * that say nothing are one line naming them all, so they are fixed in one pass. A canvas holding no original, and every
 * exploration's frames, are left as they were. A canvas that declares `redesign: true` is a redesign's from the start, before any
 * original is declared. `screens` is the declaration's list with `view` (the preflight's or the served one).
 */
export function unsaidOriginalProblems({ redesign = false, explorations, screens }) {
  const plain = (screens ?? []).filter((screen) => PERMANENT_VIEWS.has(screen.view) && !screen.explain);
  const compared = new Set();
  for (const exploration of explorations ?? []) {
    if (exploration.original) compared.add(exploration.original);
    for (const screen of exploration.screens ?? []) if (typeof screen.redesigns === "string") compared.add(screen.redesigns);
  }
  const holdsOriginal =
    redesign === true ||
    plain.some((screen) => typeof screen.redesigns === "string") ||
    (screens ?? []).some((screen) => screen.view === "reference" && !compared.has(screen.id));
  if (!holdsOriginal) return [];
  const unsaid = plain.filter((screen) => screen.redesigns === undefined).map((screen) => screen.id);
  if (unsaid.length === 0) return [];
  return [
    `${unsaid.length} frame(s) of this redesign name no original: ${unsaid.join(", ")}. A redesign's canvas carries every original ` +
      `without being asked: for each, add the original screen as a frame of the reference flow (reference: true, app: the original ` +
      `app in settings.json "apps"), with the frame's route and steps on the original app (its own steps where the original's ` +
      `presses differ), and name it from the frame with redesigns: "<its id>"; or redesigns: null for a screen the original app ` +
      `has nothing like. The frames stay where they are`,
  ];
}

/** The option a step ultimately hangs from, following `under` up to the frame that has none. */
function rootOption(inPanel, id) {
  let at = id;
  for (let hops = 0; hops < 20; hops += 1) {
    const next = inPanel.get(at)?.under;
    if (!next) return at;
    at = next;
  }
  return at;
}

/** Every declared screen's steps, parsed: an unknown step type is a problem here, in seconds, and throws in the capture. */
export function lintSteps(screens, { device = false } = {}) {
  const problems = [];
  for (const screen of screens ?? []) {
    try {
      /* A canvas taken on a phone parses its steps as the device capture does, so the device's own steps (tag=<id>) are accepted. */
      parseSteps(screen.steps, device ? { backend: "device", where: screen.id } : { where: screen.id });
    } catch (error) {
      problems.push(error.message);
    }
  }
  return problems;
}

/**
 * Every declared network rule, parsed: the canvas-wide list and each screen's own. An unknown rule, a rule for an operation twice, a
 * `writes` on a screen, an `answer` with nothing to answer is a problem here in seconds and stops the capture before any browser.
 * Rules on a frame that is not a page of the app (an explanation, which asks for no data) have nothing to act on, and are refused.
 */
export function lintNetwork(screens, canvasNetwork) {
  const problems = [];
  try {
    parseNetwork(canvasNetwork, "the canvas", { canvas: true });
  } catch (error) {
    problems.push(error.message);
  }
  for (const screen of screens ?? []) {
    try {
      parseNetwork(screen.network, screen.id);
    } catch (error) {
      problems.push(error.message);
      continue;
    }
    if (screen.network?.length && (screen.explain || !screen.url))
      problems.push(`${screen.id}: network rules on a frame that is not a page of the app (an explanation) have nothing to act on: it asks for no data`);
  }
  return problems;
}

/**
 * The rest of what a declaration can get wrong on its own, each knowable from the declaration (and, for evidence, the folder its
 * pictures live in), so the preflight learns it in seconds rather than the oracle after a capture:
 *   - an exploration that compares with today's design names it: `original` names a screen of the permanent views;
 *   - a highlight and an evidence outline are fractions of their picture; a sticky
 *     note points at a highlight the frame has; an evidence picture is on disk (when `evidenceDir` is given) and carries its size;
 *   - an explanation frame has no route, no section, no claims and is not an exploration option, and every other screen has a route;
 *   - a screen is filed under a section the canvas declares, when it declares any;
 *   - every press edge says where its press lives (`origin`) or why it cannot (`noOrigin`), or is one the explorer recorded
 *     without one (`placeless`, from `placelessEdges`), while a condition edge ("When ...") carries no origin;
 *   - every `source` file exists (when `root`, the project folder, is given): a typo would leave the stamp blind to the real file.
 */
export function lintStructure(decl, { evidenceDir, root, placeless = new Set() } = {}) {
  const problems = [];
  const screens = decl.screens ?? [];
  if (root)
    for (const screen of screens)
      for (const file of screen.source ?? [])
        if (!existsSync(path.join(root, file))) problems.push(`${screen.id}: names the file ${file} and there is no such file`);
  const explorations = decl.explorations ?? [];
  for (const exploration of explorations) {
    /* Only a question that compares has a before: one that does not, or that today's product has nothing like, names no original. */
    if (!exploration.original) {
      /* A pages exploration walks several pages: each frame names its own original (`redesigns`) or none. */
      if (comparesToday(exploration) && !exploration.pages) problems.push(`exploration ${exploration.id}: no \`original\`, and every option's switch shows the original design from it`);
    } else {
      const originalScreen = screens.find((screen) => screen.id === exploration.original);
      if (!originalScreen) problems.push(`exploration ${exploration.id}: original "${exploration.original}" is not a screen this canvas declares`);
      else if (originalScreen.view === "exploration")
        problems.push(`exploration ${exploration.id}: original "${exploration.original}" is an exploration frame, and the reference comes from the permanent views`);
    }
    for (const screen of exploration.screens ?? []) {
      for (const mark of screen.marks ?? [])
        if (![mark.x, mark.y, mark.w, mark.h].every((v) => typeof v === "number" && v >= 0 && v <= 1))
          problems.push(`${screen.id}: a highlight is outside the frame, its x, y, w and h are fractions from 0 to 1`);
      if (screen.stickyOn !== null && screen.stickyOn !== undefined && !(screen.marks ?? [])[screen.stickyOn])
        problems.push(`${screen.id}: its sticky note points at highlight ${screen.stickyOn}, which it does not have`);
      /* A missing evidence file draws an empty tile beside the frame, which reads as "no evidence". */
      for (const one of screen.evidence ?? []) {
        if (!one.file || /[\\/]/.test(one.file) || (evidenceDir && !existsSync(path.join(evidenceDir, one.file))))
          problems.push(`${screen.id}: its evidence "${one.file}" is not in design-canvas/evidence/${path.basename(evidenceDir ?? "<slug>")}/`);
        if (!(one.w > 0 && one.h > 0)) problems.push(`${screen.id}: its evidence "${one.file}" needs its pixel size, w and h`);
        for (const box of one.marks ?? [])
          if (![box.x, box.y, box.w, box.h].every((v) => typeof v === "number" && v >= 0 && v <= 1) || box.x + box.w > 1.001 || box.y + box.h > 1.001)
            problems.push(`${screen.id}: a highlight on "${one.file}" is outside the picture, its x, y, w and h are fractions from 0 to 1`);
      }
    }
  }

  /* An explanation frame is a text panel in the flows: never captured, never grouped, never an option, and it proves nothing. */
  for (const screen of screens) {
    if (screen.explain) {
      if (screen.url) problems.push(`${screen.id}: carries both a route and an explanation. There is nothing to open at an explanation frame, so drop one of them`);
      if (screen.kind) problems.push(`${screen.id}: an explanation frame filed under "${screen.kind}", but it never appears in the grouped screens, so it takes no section`);
      if (screen.view === "exploration") problems.push(`${screen.id}: an explanation frame inside an exploration, and explanations narrate flows only`);
      if ((screen.expect ?? []).length > 0 || (screen.expectMissing ?? []).length > 0)
        problems.push(`${screen.id}: claims on an explanation frame, but nothing is captured there, so nothing can be proved`);
    } else if (!screen.url) problems.push(`${screen.id}: no route and no explanation. A screen is a picture of an address or an explanation of a step, never neither`);
  }

  /* A section that nearly exists draws a heading that looks deliberate and is wrong, so a canvas that names its sections holds
     every screen to them. Adding one stays possible and becomes deliberate: declare it, with a sentence. */
  if (Array.isArray(decl.kinds) && decl.kinds.length > 0) {
    const known = new Set(decl.kinds.map((one) => one.id));
    for (const screen of screens)
      if (screen.kind && !known.has(screen.kind))
        problems.push(
          `${screen.id}: filed under "${screen.kind}", which this canvas does not declare. ` +
            `Its sections are: ${decl.kinds.map((one) => `"${one.id}" (${one.whatBelongs})`).join("; ")}. ` +
            `Move the screen into one of them, or add the section to \`kinds\` on purpose.`,
        );
  }

  /* An edge is a press unless its label starts with "When", the same reading the canvas pages use. */
  const isAction = (edge) => !String(edge.label ?? "").startsWith("When");
  for (const group of decl.groups ?? []) {
    if (!journeyFlow(group)) continue;
    for (const edge of group.edges) {
      const where = `${group.id}: edge ${edge.from} → ${edge.to}`;
      /* Every press from a live frame is highlighted: a text or a `css=` selector names any control, one of several alike or one
         without words. Only a frame with nothing pressable in its picture (an explanation, a frozen page) may go without. */
      const source = screens.find((screen) => screen.id === edge.from);
      const pictureless = Boolean(source?.explain || source?.frozen);
      /* A press the explorer recorded with no origin (`placeless`): its control is outside the picture of the frame it leaves (below
         a sheet's fold), so no highlight can be measured there, and the arrow starts at the frame, as the canvas and the check draw it. */
      if (isAction(edge) && !edge.origin && !(edge.noOrigin && pictureless) && !placeless.has(edgeKey(edge)))
        problems.push(
          `${where} ("${edge.label}") is a press with no origin: name the control it presses, by its visible text or by css= and a selector ` +
            `(one of several alike, a row without words, a control shown on hover from the frame that shows it)`,
        );
      if (isAction(edge) && edge.origin && edge.noOrigin) problems.push(`${where} declares both origin and noOrigin, and it cannot both have a place and lack one`);
      if (!isAction(edge) && edge.origin) problems.push(`${where} ("${edge.label}") is a condition with an origin, but nothing was pressed, so nothing can be highlighted`);
    }
  }
  return problems;
}

/** One edge as the explorer's record and a declaration both name it: where it leaves, where it lands, and its words. */
const edgeKey = (edge) => `${edge.from}\u0000${edge.to}\u0000${edge.label ?? ""}`;

/**
 * Whether a flow is a journey, drawn in User Flows: `isJourney` in core/types.ts, the one rule, for bare node. It has at least one
 * edge and is neither `groupedOnly` nor a `reference` flow. Takes a flow or a served group (`groups` in dump-screens.mjs).
 */
export const journeyFlow = (flow) => !flow.groupedOnly && !flow.reference && (flow.edges ?? []).length > 0;

/**
 * A flow of two or more screens with no edges, and no `groupedOnly` to say so: it is shown under Grouped Screens only (`journeyFlow`),
 * which its declaration leaves unsaid. One note per flow, never a problem, so a canvas declared this way keeps passing.
 */
export function unsaidSetNotes(decl) {
  const count = new Map();
  for (const screen of decl.screens ?? []) count.set(screen.flowId, (count.get(screen.flowId) ?? 0) + 1);
  return (decl.groups ?? [])
    .filter((group) => !group.groupedOnly && !group.reference && (group.edges ?? []).length === 0 && (count.get(group.id) ?? 0) >= 2)
    .map(
      (group) =>
        `flow "${group.id}" has ${count.get(group.id)} screens and no edges, so it is shown under Grouped Screens only, not in User Flows: ` +
        `\`groupedOnly: true\` on the flow states that`,
    );
}

/**
 * The presses the explorer recorded for a canvas without an origin (`generated/<slug>.json`, snap's own output): it leaves the
 * origin off only where the frame's picture does not show the control (explore.mjs), and the check accepts those arrows as they
 * are. Keyed by `edgeKey`; an edge changed by hand (another label, another end) is no longer the explorer's. Empty without the file.
 */
export function placelessEdges(canvasDir, slug) {
  try {
    const explored = JSON.parse(readFileSync(path.join(canvasDir, "generated", `${slug}.json`), "utf8"));
    return new Set(
      (explored?.flows ?? []).flatMap((flow) => (Array.isArray(flow?.edges) ? flow.edges : []).filter((edge) => edge && !edge.origin && !edge.noOrigin).map(edgeKey)),
    );
  } catch {
    return new Set();
  }
}

/* Words an answer carries about itself rather than about a record: a GraphQL type name, a page cursor or token, a status line. */
const ANSWER_WORDS = /^(?:__typename|status|message|next|previous|.*cursor|.*token)$/i;

/**
 * What a rule's data holds: `empty`, the path of its first empty list (`data`, `data.contacts.items`) or null, and `content`,
 * whether it holds a list with rows or any text besides the answer's own words (`ANSWER_WORDS`). Counts, flags and nulls are
 * neither, so `{ items: [], totalRecords: 0 }` is an empty list and `{ name: "Ana", tags: [] }` a record with one.
 */
export function answerShape(data) {
  let empty = null;
  let content = false;
  const walk = (value, at, key) => {
    if (content) return;
    if (Array.isArray(value)) {
      if (value.length > 0) content = true;
      else empty ??= at;
    } else if (value && typeof value === "object") for (const [name, one] of Object.entries(value)) walk(one, `${at}.${name}`, name);
    else if (typeof value === "string" && value.trim() && !ANSWER_WORDS.test(key ?? "")) content = true;
  };
  walk(data, "data", null);
  return { empty, content };
}

/**
 * An empty state proves itself with `expectMissing` (references/declaration.md): every word an empty list page shows is also on
 * the same page full, so only what it does not show tells it from a page that failed to draw its rows. A frame whose own network
 * rule answers with nothing but an empty list declares it, unless another rule of its own answers the page's other content. The
 * explorer's frames (`stateKind`) are held to it too: the explorer writes the field itself (`missingProof` in explore-pages.mjs).
 * Not held to it: an exploration's frames and befores (written from a question map, which has no field for it), and an empty state
 * the explorer made that claims nothing (`stateKind`, its `dataState: "empty"` mark and one rule, `claimsNothing` in data-states.mjs): the rows it lost
 * have no words to name, so the capture proves it by its picture against the page at rest and drops it when the two are one.
 */
export function emptyAnswerProblems(screens) {
  const problems = [];
  for (const screen of screens ?? []) {
    if (!screen.url || screen.explain || screen.view === "exploration" || screen.view === "reference") continue;
    if ([screen.expectMissing ?? []].flat().some((one) => typeof one === "string" && one.trim())) continue;
    if (screen.stateKind && screen.dataState === "empty" && dataStateOf(screen) && claimsNothing(screen)) continue;
    /* A refusal (`errors`) is a failed state, not an empty one. */
    const answers = (screen.network ?? [])
      .filter((rule) => rule && typeof rule === "object" && "answer" in rule && !(Array.isArray(rule.errors) && rule.errors.length > 0))
      .map((rule) => ({ rule, ...answerShape(rule.data) }));
    const empty = answers.find((one) => one.empty && !one.content);
    if (!empty || answers.some((one) => one.content)) continue;
    problems.push(
      `${screen.id}: its network rule answers ${empty.rule.answer} with an empty list (${empty.empty}) and the frame declares no expectMissing, so a page ` +
        `that failed to draw its rows would pass as this empty state: add expectMissing: ["<words the page shows only when that list has rows: a row's text, a column header>"]`,
    );
  }
  return problems;
}

/** Each rule of the canvas's list and of every page frame's own: `{ where, rule }`, `where` the frame's id or "the canvas". */
function eachRule(screens, canvasNetwork) {
  const out = [];
  for (const rule of Array.isArray(canvasNetwork) ? canvasNetwork : []) out.push({ where: "the canvas", rule });
  for (const screen of screens ?? []) {
    if (!screen?.url || screen.explain || !Array.isArray(screen.network)) continue;
    for (const rule of screen.network) out.push({ where: screen.id, rule });
  }
  return out.filter(({ rule }) => rule && typeof rule === "object" && !Array.isArray(rule));
}

/** Names in a sentence: "`a`, `b` and `c`", at most eight and how many more. */
function listed(names) {
  const shown = names.slice(0, 8).map((one) => `\`${one}\``);
  if (names.length > 8) return `${shown.join(", ")} and ${names.length - 8} more`;
  return shown.length > 1 ? `${shown.slice(0, -1).join(", ")} and ${shown.at(-1)}` : shown[0];
}

/**
 * A hand-written answer that lacks a field its operation asks for (`answerMissing` in graphql-fields.mjs): the app's client
 * takes such a reply for a failed or partial one, so the frame shows an error state the declaration never meant. Only an
 * `answer` that names a GraphQL operation, gives `data` as an object and no `errors`; an operation with no readable document in
 * the project gives no verdict and no problem. `root` is the project folder the documents are read from.
 */
export function answerFieldProblems(screens, canvasNetwork, { root, missing = answerMissing } = {}) {
  if (!root) return [];
  const problems = [];
  const rules = eachRule(screens, canvasNetwork);
  /* Every operation answered, looked up in one search of the project rather than one per rule. */
  if (missing === answerMissing) findOperations(root, rules.map(({ rule }) => rule.answer).filter((one) => typeof one === "string" && !one.includes("/")));
  for (const { where, rule } of rules) {
    if (typeof rule.answer !== "string" || rule.answer.includes("/")) continue;
    if (Array.isArray(rule.errors) && rule.errors.length > 0) continue;
    const found = missing(root, rule.answer, rule.data);
    if (!found || found.missing.length === 0) continue;
    problems.push(
      `${where}: its answer to ${rule.answer} lacks ${listed(found.missing)}, which the operation asks for (${found.files.slice(0, 2).join(", ")}), so the ` +
        `app may take the reply for a failed one and draw its error state: add each to data, as null where the page should show nothing`,
    );
  }
  return problems;
}

/**
 * A rule whose name has no "/" is matched against GraphQL operation names only, so a part of an address written without its "/"
 * (`chunk_upload` for `/files/chunk_upload`) matches no request, ever. A note, never a problem: named only when a complete
 * search of the project's source finds no operation of that name and nothing that may send one (`operationNamed`).
 */
export function addressHints(screens, canvasNetwork, { root, named = operationNamed } = {}) {
  if (!root) return [];
  const notes = [];
  for (const { where, rule } of eachRule(screens, canvasNetwork)) {
    const kind = ["hold", "fail", "answer"].find((one) => typeof rule[one] === "string");
    if (!kind || rule[kind].includes("/")) continue;
    if (named(root, rule[kind]) !== false) continue;
    notes.push(
      `${where}: the rule ${kind} "${rule[kind]}" names no GraphQL operation in this project's source, and a rule matches a part of a ` +
        `request's address only when it holds a "/", so it matches no request: write "/${rule[kind]}" to match an address that contains it`,
    );
  }
  return notes;
}

/**
 * Every static rule in one call: the preflight runs it on the declaration file. `shots` is the last capture's manifest list (for the switches to today's screen),
 * `evidenceDir` the folder the evidence pictures must be in, `root` the project folder the `source` paths are relative to. Returns the
 * problems by kind, `notes` (a network rule that can match no request, a set to compare its declaration leaves unsaid), and `without`: the exploration frames that declare null (a
 * note, not a problem). Given `root`, an answer is checked against the fields its operation asks for (`answerFieldProblems`).
 */
export function lintAll(decl, { shots = [], evidenceDir, root, placeless, device = false } = {}) {
  /* An answer is held to its operation's fields only once every rule parses. */
  const parsed = lintNetwork(decl.screens, decl.network);
  const networkProblems = parsed.length > 0 ? parsed : answerFieldProblems(decl.screens, decl.network, { root });
  const today = todaySwitchProblems({ explorations: decl.explorations, screens: decl.screens, shots });
  const remembered = new Map((shots ?? []).filter((shot) => shot.today).map((shot) => [shot.screenId, shot.today]));
  const plain = plainTodayProblems({ explorations: decl.explorations, screens: decl.screens, remembered });
  return {
    declaration: [
      ...lintDeclaration(decl),
      ...today.problems,
      ...plain.problems,
      ...unsaidOriginalProblems({ redesign: decl.redesign, explorations: decl.explorations, screens: decl.screens }),
      ...lintStructure(decl, { evidenceDir, root, placeless }),
      ...handWrittenOpens(decl.screens),
      ...emptyAnswerProblems(decl.screens),
    ],
    steps: lintSteps(decl.screens, { device }),
    network: networkProblems,
    /* Printed by the preflight, never a reason to stop. */
    notes: [...(parsed.length > 0 ? [] : addressHints(decl.screens, decl.network, { root })), ...unsaidSetNotes(decl)],
    without: today.without,
    plainWithout: plain.without,
    unnamedToday: plain.unnamed,
  };
}

/* ------------------------------------------------------------------ the pinned states, against the states file */

/**
 * The state names a states file can answer to, read from its text (and the canvas files it imports): every quoted string and
 * every plain object key is a name, and a template literal that builds names (`` `failed-${kind}` ``) stands for every name that
 * starts with its fixed part. Reading the text, not running it, keeps this a file check; a name it cannot see is reported, and
 * the capture is the final word (it fails a frame whose state the page says it does not have).
 */
export function stateNames(texts) {
  const names = new Set();
  const prefixes = [];
  /* A name is a string where a state is named: a key (`"menu-open":`), the first of a pair (`["menu-open", apply]`), a case or a
     comparison. A string that is a value (`status: "Pending"`) is not one. */
  const named = (text, index, length) => {
    const before = text.slice(Math.max(0, index - 12), index);
    const after = text.slice(index + length, index + length + 4);
    return /^\s*:/.test(after) || (/\[\s*$/.test(before) && /^\s*(?:,|\]\s*:)/.test(after)) || /\bcase\s*$/.test(before) || /[!=]==?\s*$/.test(before) || /^\s*[!=]==?/.test(after);
  };
  for (const text of texts) {
    for (const match of text.matchAll(/(["'])((?:\\.|(?!\1)[^\\\n])*)\1/g)) if (named(text, match.index, match[0].length)) names.add(match[2]);
    for (const match of text.matchAll(/`([^`]*)`/g)) {
      if (!named(text, match.index, match[0].length)) continue;
      const at = match[1].indexOf("${");
      if (at === -1) names.add(match[1]);
      else if (at > 0) prefixes.push(match[1].slice(0, at));
    }
    for (const match of text.matchAll(/(?:^|[{,\s])([A-Za-z_$][\w$]*)\s*:/gm)) names.add(match[1]);
    /* A state written as a method (`"menu-open"() {`, `menuOpen() {`, `async name() {`): a name, then its parameters, then its
       body. A function the file declares for itself (`function helper() {`) and a statement (`if (...) {`) are not states. */
    for (const match of text.matchAll(/(?:^|[{,\s])(?:(?:async|get|set)\s+)?\*?\s*(?:(["'])((?:\\.|(?!\1)[^\\\n])*)\1|([A-Za-z_$][\w$]*))\s*\([^()]*\)\s*\{/gm)) {
      const name = match[2] ?? match[3];
      if (match[3] && STATEMENTS.has(name)) continue;
      if (/\bfunction\s*\*?\s*$/.test(text.slice(Math.max(0, match.index - 12), match.index + 1))) continue;
      names.add(name);
    }
  }
  return { names, prefixes };
}

/** Words that open a statement with parentheses and a block, which a method shape would otherwise read as a state's name. */
const STATEMENTS = new Set(["if", "for", "while", "switch", "catch", "with", "function", "return", "typeof", "await", "yield", "do", "else"]);

/** The states file the capture runs, project-relative: states.js on a stack that pins through the canvas runtime, else states.ts. */
export const statesFileFor = (adapter) => (adapter?.stack?.pin === "runtime" ? STATES_FILE : PINS_FILE);

/**
 * Do the states files build their names in code from something read elsewhere (`[s.id, apply]`, `[key]: apply`, names imported
 * from outside the canvas's project folder)? Then the names cannot be read from the text, and the capture's own mark for an
 * unknown pin is the guard.
 */
export const statesBuiltInCode = (texts) =>
  (texts ?? []).some((text) => /\[\s*[A-Za-z_$][\w$.]*\s*,\s*(?:async\s*)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*=>/.test(text) || /\[\s*[A-Za-z_$][\w$.]*\s*\]\s*:/.test(text));

/**
 * Every pinned state exists: a frame whose `state` the states file does not have renders the default under the state's name.
 * `statesTexts` is the states file's text plus the canvas files it imports, or null when the project has no states file.
 * Frozen history is exempt: its state is gone by definition, and its picture is never retaken.
 */
export function unknownStateProblems(screens, statesTexts) {
  return unknownStates(screens, statesTexts).problems;
}

/**
 * The same check as problems and notes: a pin the text cannot vouch for, when the names are built in code, is a note. `file` is
 * the states file the capture runs (`statesFileFor`), as the lines name it.
 */
export function unknownStates(screens, statesTexts, { file = PINS_FILE } = {}) {
  const pinned = (screens ?? []).filter((screen) => screen.state && !screen.frozen && !screen.explain);
  if (pinned.length === 0) return { problems: [], notes: [] };
  if (statesTexts === null)
    return { problems: pinned.map((screen) => `${screen.id}: pins the state "${screen.state}" and this project has no ${file}`), notes: [] };
  const { names, prefixes } = stateNames(statesTexts);
  const unknown = pinned.filter((screen) => !names.has(screen.state) && !prefixes.some((prefix) => screen.state.startsWith(prefix)));
  if (unknown.length === 0) return { problems: [], notes: [] };
  if (statesBuiltInCode(statesTexts))
    return {
      problems: [],
      notes: [`${file} builds its state names in code, so ${unknown.length} pinned state(s) could not be checked from its text (${unknown.slice(0, 4).map((screen) => `"${screen.state}"`).join(", ")}); the capture marks a pin the page does not have`],
    };
  return {
    problems: unknown.map((screen) => `${screen.id}: pins the state "${screen.state}", which ${file} does not have, so the frame would show the default: add the state, or name one that exists`),
    notes: [],
  };
}

/* ------------------------------------------------------------------ coverage: what the declared screens reach */

/** A surface rendered from more files than this is a shared part (the shell every dialog is built on), not one flow's surface. */
export const SHARED_SURFACE_FILES = 5;

/**
 * Links and navigations to an address inside the app: `href="/x"`, `href={"/x"}`, a router's or history's `push("/x")` and
 * `replace`, `navigate`, `redirect`, each also through one wrapping call (`push(withBase("/x"))`). Template parts stand for one
 * path segment. A string's own `replace("/", "")` is not a navigation, so `push` and `replace` need a router or history before them.
 */
const ROUTE_RES = [
  /\bhref\s*=\s*\{?\s*(?:[\w.]+\(\s*)?["'`](\/(?!\/)[^"'`?#\s]*)/g,
  /\b(?:\w*(?:router|history|navigation)\w*\.(?:push|replace)|navigate|redirect)\(\s*(?:[\w.]+\(\s*)?["'`](\/(?!\/)[^"'`?#\s]*)/gi,
];

/** An address as path segments, a `*` for any segment built in code. Null for what is not a page (an API, a file, a build asset). */
export function routePattern(raw) {
  const segments = String(raw)
    .split("?")[0]
    .split("/")
    .filter(Boolean)
    .map((segment) => (/\$\{|\[/.test(segment) ? "*" : segment));
  if (/^(api|_next|design-canvas)$/.test(segments[0] ?? "")) return null;
  if (/\.[a-z0-9]{2,5}$/i.test(segments.at(-1) ?? "")) return null;
  return segments;
}

/** Is the name nothing but its kind's word (`Dialog`, `DropdownMenu` is not)? */
const nameIsKindOnly = (name) => surfaceKind(name) !== null && !/[a-z0-9][A-Z]/.test(name);

/** Does a link pattern land on a declared address? Same length, each segment equal or built in code. */
const sameRoute = (link, declared) => link.length === declared.length && link.every((one, at) => one === "*" || declared[at] === "*" || one === declared[at]);

/** Where a component used in a file is defined: the file it is imported from (resolved), the file itself, or null (a package). */
function definitionOf(name, text, file, root) {
  for (const match of text.matchAll(IMPORT_RE)) {
    const spec = match[1] ?? match[2];
    if (!spec || !new RegExp(`(?<![\\w$])${name}(?![\\w$])`).test(match[0].slice(0, match[0].lastIndexOf(spec)))) continue;
    return resolveSpecifier(spec, file, root);
  }
  return new RegExp(`(?:function|const|let|class)\\s+${name}\\b`).test(text) ? file : null;
}

/**
 * What the declared screens reach that no frame shows, read from files alone: across the import closure of every screen's `source`,
 *   - the dialogs, sheets and menus rendered there (a JSX tag whose name says so, by the name table in components.mjs, defined in
 *     a component file of the project) whose file no frame lists in its `source`. Left out: a package's primitive, a name that is
 *     only the kind (`Dialog`), a shell that takes its content as `children`, and a part rendered from more than
 *     `SHARED_SURFACE_FILES` files;
 *   - the addresses linked or navigated to that no frame's `route` lands on.
 * `screens` are this canvas's, `declared` every canvas's (`{ routes, sources }`, so a surface another canvas shows counts). A note,
 * never a failure: a declared flow can be complete without every dialog it opens.
 */
export function coverageGaps({ root, screens, declared }) {
  const entries = [...new Set((screens ?? []).filter((screen) => !screen.explain).flatMap((screen) => screen.source ?? []))];
  const files = filesReachedFrom(entries, root).filter((rel) => /\.(tsx|jsx|ts|js)$/.test(rel) && !/(^|\/)(design-canvas|node_modules)\//.test(rel));
  const surfaces = new Map();
  const links = new Map();
  for (const rel of files) {
    const at = path.join(root, rel);
    let text;
    try {
      text = stripComments(readFileSync(at, "utf8"));
    } catch {
      continue;
    }
    for (const re of ROUTE_RES)
      for (const match of text.matchAll(re)) {
        const pattern = routePattern(match[1]);
        if (pattern && !links.has(`/${pattern.join("/")}`)) links.set(`/${pattern.join("/")}`, { pattern, from: rel });
      }
    for (const name of new Set([...text.matchAll(/<([A-Z][\w$]*)(?=[\s/>])/g)].map((match) => match[1]))) {
      const kind = surfaceKind(name);
      /* A name that is only its kind (`Dialog`, `Menu`) is the primitive itself, not one flow's surface. */
      if (!kind || nameIsKindOnly(name)) continue;
      const defined = definitionOf(name, text, at, root);
      /* Defined in a component file of the project; a package's primitive, an icon set or a re-export is not a surface of a flow. */
      if (!defined || !/\.(tsx|jsx)$/.test(defined)) continue;
      const file = path.relative(root, defined).split(path.sep).join("/");
      const key = `${file}#${name}`;
      if (!surfaces.has(key)) surfaces.set(key, { name, kind, file, renderers: new Set() });
      surfaces.get(key).renderers.add(rel);
    }
  }
  /* A shell takes its content as `children` (a dialog wrapper every dialog is built on): what it shows is decided by its caller. */
  const isShell = (one) => {
    try {
      const text = stripComments(readFileSync(path.join(root, one.file), "utf8"));
      return new RegExp(`(?:function\\s+${one.name}\\s*(?:<[^>]*>)?\\(|\\b${one.name}\\s*=\\s*(?:[\\w.]+\\()?\\s*\\()\\s*\\{[^}]*\\bchildren\\b`).test(text);
    } catch {
      return false;
    }
  };
  const sources = new Set(declared.sources);
  const routes = declared.routes.map((route) => routePattern(route) ?? []);
  return {
    surfaces: [...surfaces.values()]
      .filter((one) => one.renderers.size <= SHARED_SURFACE_FILES && !sources.has(one.file) && !isShell(one))
      .map(({ name, kind, file }) => ({ name, kind, file }))
      .sort((a, b) => a.file.localeCompare(b.file)),
    routes: [...links]
      .filter(([, one]) => !routes.some((route) => sameRoute(one.pattern, route)))
      .map(([route, one]) => ({ route, from: one.from }))
      .sort((a, b) => a.route.localeCompare(b.route)),
  };
}

/** The note for the preflight, or null when everything reached is on a canvas. Each list is capped, with the rest counted. */
export function coverageNote({ surfaces, routes }, cap = 10) {
  if (surfaces.length === 0 && routes.length === 0) return null;
  const list = (items, show) => items.slice(0, cap).map(show).join(", ") + (items.length > cap ? `, and ${items.length - cap} more` : "");
  const parts = [
    surfaces.length > 0 && list(surfaces, (one) => `${one.kind} ${one.name} (${one.file})`),
    routes.length > 0 && `${routes.length === 1 ? "route" : "routes"} ${list(routes, (one) => `${one.route} (linked from ${one.from})`)}`,
  ].filter(Boolean);
  return `Reachable but not on the canvas: ${parts.join("; ")}. Declare a frame for each one the work touches; a frame lists the surface's file in its \`source\``;
}

/* ------------------------------------------------------------------ coverage on a phone or tablet: what only a gesture reaches */

/**
 * The gestures a device explorer cannot make, by the platform's source: the explorer taps, types and scrolls, so a state reached
 * only by a swipe, a long press, a drag, a pinch or a pull is never explored. Each entry: the files it is read in, and the
 * patterns that name a gesture, each with its words.
 */
const GESTURE_SOURCES = {
  ios: {
    exts: [".swift"],
    skip: [],
    patterns: [
      [/\.swipeActions\b|SwipeActionsConfiguration|UISwipeGestureRecognizer/, "swipe actions"],
      [/\.onLongPressGesture\b|\bLongPressGesture\b|UILongPressGestureRecognizer|\.contextMenu\b/, "long press"],
      [/\bDragGesture\b|UIPanGestureRecognizer|\.draggable\(|\.onDrag\b/, "drag"],
      [/\bMagnif(?:y|ication)Gesture\b|\bRotat(?:e|ion)Gesture\b|UIPinchGestureRecognizer/, "pinch"],
      [/\.refreshable\b|UIRefreshControl/, "pull to refresh"],
    ],
  },
  android: {
    exts: [".kt", ".java"],
    skip: [],
    patterns: [
      [/\bSwipeToDismiss(?:Box)?\b|\bswipeable\(|\banchoredDraggable\(|\bItemTouchHelper\b/, "swipe"],
      [/\bonLongClick\s*=|\bonLongPress\s*=|setOnLongClickListener/, "long press"],
      [/\bdetectDragGestures\w*\(|\bdraggable\(|dragAndDropSource/, "drag"],
      [/\bdetectTransformGestures\(|\btransformable\(|ScaleGestureDetector/, "pinch"],
      [/\bpullRefresh\(|\bPullToRefreshBox\b|\bPullRefreshIndicator\b|SwipeRefreshLayout/, "pull to refresh"],
    ],
  },
  flutter: {
    exts: [".dart"],
    skip: [],
    patterns: [
      [/\bDismissible\(|\bSlidable\(/, "swipe"],
      [/\bonLongPress\w*\s*:|\bLongPressDraggable\(/, "long press"],
      [/\bonPan\w*\s*:|\bon(?:Horizontal|Vertical)Drag\w*\s*:|\bDraggable\(/, "drag"],
      [/\bonScale\w*\s*:|\bInteractiveViewer\(/, "pinch"],
      [/\bRefreshIndicator\(/, "pull to refresh"],
    ],
  },
  "react-native": {
    exts: [".tsx", ".jsx", ".ts", ".js"],
    /* The native projects beside the JavaScript hold no screens of the app. */
    skip: ["ios", "android"],
    patterns: [
      [/\b(?:Reanimated)?Swipeable\b|\bSwipeListView\b/, "swipe"],
      [/\bonLongPress\s*[=:]/, "long press"],
      [/\bPanResponder\b|\bGesture\.Pan\(|\bPanGestureHandler\b/, "drag"],
      [/\bGesture\.Pinch\(|\bPinchGestureHandler\b/, "pinch"],
      [/\bRefreshControl\b/, "pull to refresh"],
    ],
  },
};

/**
 * The text with its `//` and `/* *\/` comments blanked, every line kept where it was (Swift, Kotlin, Java, Dart and JavaScript all
 * comment this way), so a gesture only talked about in a comment is not read and a found one keeps its line number. Quoted
 * strings are skipped over (a backtick string may span lines), so a `//` inside a URL is no comment.
 */
function blankComments(text) {
  const src = String(text ?? "");
  let out = "";
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (c === "/" && src[i + 1] === "/") {
      while (i < src.length && src[i] !== "\n") i += 1;
    } else if (c === "/" && src[i + 1] === "*") {
      const end = src.indexOf("*/", i + 2);
      const stop = end === -1 ? src.length : end + 2;
      out += src.slice(i, stop).replace(/[^\n]/g, " ");
      i = stop;
    } else if (c === '"' || c === "'" || c === "`") {
      let k = i + 1;
      while (k < src.length && src[k] !== c && (c === "`" || src[k] !== "\n")) k += src[k] === "\\" ? 2 : 1;
      out += src.slice(i, k + 1);
      i = k + 1;
    } else {
      out += c;
      i += 1;
    }
  }
  return out;
}

/** Folders never read for gestures: installed packages, build output, tool caches, the canvas's own folder. */
const GESTURE_SKIPPED = new Set(["node_modules", "Pods", "build", "DerivedData", "dist", "out", "vendor", "design-canvas", ".build", ".dart_tool", ".gradle", ".expo", "generated"]);
/** The most source files read: a note is not worth minutes on a huge tree. */
const GESTURE_FILE_CAP = 4000;

/**
 * The states only a gesture reaches, read from the app's source: `[{ gesture, file, line }]`, one per gesture per file (its first
 * line), in file order. `platform` is a phone or tablet platform (`platformOf`); any other gives none.
 */
export function gestureGaps({ root, platform }) {
  const source = GESTURE_SOURCES[platform];
  if (!source) return [];
  const files = [];
  const walk = (dir, top) => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    } catch {
      return;
    }
    for (const entry of entries) {
      if (files.length >= GESTURE_FILE_CAP) return;
      if (entry.name.startsWith(".") && entry.name !== ".") continue;
      const at = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (GESTURE_SKIPPED.has(entry.name) || (top && source.skip.includes(entry.name))) continue;
        walk(at, false);
      } else if (entry.isFile() && source.exts.includes(path.extname(entry.name))) files.push(at);
    }
  };
  walk(root, true);
  const found = [];
  for (const file of files) {
    let lines;
    try {
      lines = blankComments(readFileSync(file, "utf8")).split("\n");
    } catch {
      continue;
    }
    const rel = path.relative(root, file).split(path.sep).join("/");
    const seen = new Set();
    lines.forEach((text, at) => {
      for (const [pattern, gesture] of source.patterns)
        if (!seen.has(gesture) && pattern.test(text)) {
          seen.add(gesture);
          found.push({ gesture, file: rel, line: at + 1 });
        }
    });
  }
  return found;
}

/** The note for a device canvas's preflight, or null when no gesture was found. The list is capped, with the rest counted. */
export function gestureNote(gaps, cap = 10) {
  if (!gaps?.length) return null;
  const shown = gaps.slice(0, cap).map((one) => `${one.gesture} (${one.file}:${one.line})`).join(", ");
  return (
    `Only a gesture reaches these, and the explorer taps, types and scrolls: ${shown}${gaps.length > cap ? `, and ${gaps.length - cap} more` : ""}. ` +
    "For each one the work touches, pin each state one of them opens as a state of the app and declare its frame"
  );
}

/* ------------------------------------------------------------------ the claims, against the shipped copy */

/**
 * Every `expect` claim of every screen of the app, with the screen it belongs to. An explanation frame proves nothing, and frozen
 * history is never captured again.
 */
export function collectClaims(screens) {
  const claims = [];
  for (const screen of screens ?? []) {
    /* A frame of another app (`app`: today's app, built from another commit) ships that commit's copy, not this checkout's. */
    if (screen.explain || screen.frozen || screen.app) continue;
    const list = Array.isArray(screen.expect) ? screen.expect : screen.expect ? [screen.expect] : [];
    for (const claim of list) if (typeof claim === "string" && claim.trim()) claims.push({ screen: screen.id, claim });
  }
  return claims;
}

/** Every string value in a locale file with the key path that holds it: `{ key: ["product", "copy", "title"], value }`. */
export function flattenLocaleEntries(json) {
  const out = [];
  const walk = (value, key) => {
    if (typeof value === "string") out.push({ key, value });
    else if (Array.isArray(value)) value.forEach((one, at) => walk(one, [...key, String(at)]));
    else if (value && typeof value === "object") for (const [name, one] of Object.entries(value)) walk(one, [...key, name]);
  };
  walk(json, []);
  return out;
}

/** Every string value in a locale file, nested however the project nests it. */
export function flattenLocale(json) {
  const out = [];
  const walk = (value) => {
    if (typeof value === "string") out.push(value);
    else if (Array.isArray(value)) value.forEach(walk);
    else if (value && typeof value === "object") Object.values(value).forEach(walk);
  };
  walk(json);
  return out;
}

const PLACEHOLDER_SOURCE = String.raw`\{\{?[^{}]*\}?\}|%[sd]|\$\{[^}]*\}|<[a-z0-9]+>`;
/** One that tests (no `g`, so it keeps no state between calls) and one that splits. */
const HAS_PLACEHOLDER = new RegExp(PLACEHOLDER_SOURCE, "i");
const SPLIT_PLACEHOLDER = new RegExp(PLACEHOLDER_SOURCE, "gi");

/**
 * Does a template ("Saved {name}") produce this claim? The literal parts must appear in order, each placeholder standing for
 * anything. Unanchored, because a claim is a piece of what the page says. A template with under four literal characters
 * matches everything and so matches nothing.
 */
export function templateMatches(template, claim) {
  const pattern = templatePattern(template);
  return pattern ? pattern.test(claim) : false;
}

/** A template as a regular expression, or null when it is not one worth matching: no placeholder, or too little of its own. */
function templatePattern(template) {
  if (!HAS_PLACEHOLDER.test(template)) return null;
  const parts = template.split(SPLIT_PLACEHOLDER);
  if (parts.join("").trim().length < 4) return null;
  try {
    return new RegExp(parts.map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join(".*?"), "s");
  } catch {
    return null;
  }
}

/** A string for comparing copy that differs only in case, spacing and closing punctuation. */
const loose = (text) => text.toLowerCase().replace(/\s+/g, " ").replace(/^[\s"'.,:;!?()-]+|[\s"'.,:;!?()-]+$/g, "");

/**
 * Every claim against what the app ships. Three outcomes, and none of them fails a run on its own, because a static read
 * of a locale file cannot know what the page renders:
 *
 *   drift    no exact match anywhere, but a shipped string is the same words in another case or with other closing
 *            punctuation: the capture will miss it, unless the page renders the text transformed (`innerText` applies CSS
 *            `text-transform`, so "Save Changes" can be on a page whose locale says "Save changes"). The caller reports it
 *            and lets the live check, which reads the page, decide.
 *   unknown  no match at all. The claim may be data (a name, a number, a seeded record).
 *   (found)  exact in a locale string, in a template a locale string fills, literally in the source, or proved by the last
 *            capture (`proven`, a set of `<screen>\u0000<claim>` the manifest recorded as met): the page itself said so.
 *
 * `locale` is the list of shipped strings, `source` the project's source text as one string. Drift is judged against the
 * locale strings only: a case-insensitive hit in source code matches variable names, and a preflight that called "Tasks" a
 * drift from `tasks` would be wrong every time.
 */
export function claimFindings({ claims, locale, source, proven = new Set() }) {
  const localeText = locale.join("\u0000");
  /* Compiled once, outside the loop: a real locale has thousands of templates and a canvas hundreds of claims. */
  const templates = locale.map(templatePattern).filter(Boolean);
  const localeLoose = locale.map((one) => [one, loose(one)]);
  const drift = [];
  const unknown = [];
  let found = 0;
  /* The same claim on twenty frames is one question. */
  const answered = new Map();
  const answer = (claim) => {
    if (answered.has(claim)) return answered.get(claim);
    let result;
    if (localeText.includes(claim) || templates.some((pattern) => pattern.test(claim)) || source.includes(claim)) result = { found: true };
    else {
      const wanted = loose(claim);
      const words = wanted.split(" ").length;
      const near = localeLoose.find(([, text]) => text === wanted || (words >= 2 && wanted.length >= 8 && text.includes(wanted)));
      result = near ? { drift: near[0] } : { unknown: true };
    }
    answered.set(claim, result);
    return result;
  };
  const reportedUnknown = new Set();
  for (const { screen, claim } of claims) {
    if (proven.has(`${screen}\u0000${claim}`)) {
      found += 1;
      continue;
    }
    const result = answer(claim);
    if (result.found) found += 1;
    else if (result.drift) drift.push({ screen, claim, shipped: result.drift });
    else if (!reportedUnknown.has(claim)) {
      /* One note per unknown claim however many frames repeat it. A drift is per frame: each of them fails its capture. */
      reportedUnknown.add(claim);
      unknown.push({ screen, claim });
    }
  }
  return { drift, unknown, found };
}

/* ------------------------------------------------------------------ the claims of a frame whose sources changed */

/**
 * A frame's claims are proved by its last capture only while the code that drew it is the same. Once a file its picture was made
 * from changed (the capture stamp, `staleFrames` in recapture.mjs), that proof says nothing about the page the new code draws, and
 * the project-wide search above is no proof either: a reworded sentence leaves its old locale entry behind, unused, and the old
 * label may still be on another page. So such a frame's claims are judged against its own current strings:
 *
 *   - the text of every file its sources reach now (the capture's import walk, its pinned state's imports), literally, with
 *     whitespace collapsed, or through a template there (`${x}` in a template literal, `{x}` in JSX text);
 *   - the locale strings those files use: an entry counts when its key path, from its last two segments up, appears in them
 *     ("copy.title" for `product.copy.title`, a plural ending such as `_other` dropped), or its last segment quoted when the
 *     files use a `keyPrefix`; and the templates among those strings;
 *   - its network answers, its steps and, for a pinned frame, the pins file, where seeded data lives.
 *
 * A frame that declares no `source` has no known scope, so the whole project is its scope there and only the capture's proof
 * stops counting. A claim a live visit read on the same code (`provenNow` in live-pass.mjs) is proved. Only an edit to a file
 * that can hold copy counts: a stylesheet, the design tokens and the review's own adapters change no words.
 *
 * Returns { changed: Map<frame id, changed files>, stale: [{ screen, claim, closest, elsewhere }], judged }: `closest` is the
 * nearest string the frame still has (null when none is near), `elsewhere` the file the text is still in when the frame's code no
 * longer reaches it (a locale file or app source, never a test; null when it is nowhere). A claim with neither has no trace in
 * the project at all: copy that is gone, or data the app fetches, which only a page can tell apart (`traceless`). Pure apart
 * from reading the project's files; the caller says what to do with it.
 */
export function staleClaims({ root, screens, declaration = {}, shots = [], texts, memory = null, hashOf, cache = new Map() }) {
  const globals = new Set(globalInputs(root));
  const holdsCopy = (rel) => (holdsText(root, rel) || rel.startsWith(`${PINS_FILE}#`)) && !globals.has(rel);
  const claimed = (screens ?? []).filter((screen) => !screen.explain && !screen.frozen && !screen.app && claimList(screen).length > 0);
  const { stale: edited } = staleFrames({ frames: claimed, shots, hashOf, root });
  const changed = new Map(edited.filter((one) => one.why === "edited" && one.files.some(holdsCopy)).map((one) => [one.id, one.files]));
  const stale = [];
  for (const screen of claimed) {
    if (!changed.has(screen.id)) continue;
    const scope = claimScope({ root, screen, declaration, texts, cache, changedFiles: changed.get(screen.id) });
    for (const claim of claimList(screen)) {
      if (scope.has(claim) || provenNow(memory, screen.id, claim, hashOf)) continue;
      /* Digits, amounts and signs alone are data: no file is where they live, and none is near them. */
      if (!WORDS.test(claim)) {
        stale.push({ screen: screen.id, claim, closest: null, elsewhere: null });
        continue;
      }
      /* The frame's own words in another case: the stylesheet may show them uppercased, which only the page tells (a note, as the
         project-wide check says of a claim that differs from a shipped string only in case). */
      const cased = scope.inOtherCase(claim);
      if (cased) {
        stale.push({ screen: screen.id, claim, closest: cased, elsewhere: null, caseOnly: true });
        continue;
      }
      const elsewhere = whereInProject(claim, texts);
      stale.push({ screen: screen.id, claim, closest: scope.closest(claim), elsewhere });
    }
  }
  return { changed, stale, judged: changed.size };
}

/** A stale claim with no trace in the project: no near string, and its text in no file the app ships. */
export const traceless = (one) => !one.closest && !one.elsewhere;

/** A stale claim that a page decides, never the files: one with no trace in the project, or the frame's own words in another case. */
export const pageDecides = (one) => traceless(one) || Boolean(one.caseOnly);

/** One stale claim as a problem line of the preflight. */
export function staleClaimLine({ screen, claim, closest, elsewhere, caseOnly = false }) {
  if (caseOnly)
    return `${screen}: "${claim}" is its current string "${closest}" in another case, and its sources changed since its picture; the page decides whether it shows it so (CSS text-transform)`;
  return (
    `${screen}: "${claim}" is in none of its current strings, and its sources changed since its picture` +
    (closest ? ` (closest current string: "${closest}")` : "") +
    (elsewhere ? `; the text is still in ${elsewhere}, which its code no longer reaches` : "") +
    (!closest && !elsewhere ? "; it is in no file now: copy that is gone, or data the app fetches, which a live visit decides" : "")
  );
}

/**
 * The option registry, where a frame's import walk stops (`OPTION_REGISTRY` in explore-map.mjs, the same path). Not imported from
 * there: explore-map.mjs loads this file from inside its own top-level await (`staleAfterRetire`), and a module that imports a
 * module still in its top-level await waits for ever.
 */
export const OPTION_REGISTRY_FILE = "design-canvas/generated/explore.tsx";

const claimList = (screen) => (Array.isArray(screen.expect) ? screen.expect : screen.expect ? [screen.expect] : []).filter((one) => typeof one === "string" && one.trim());
const collapse = (text) => text.replace(/\s+/g, " ");
const PLURAL_END = /_(?:zero|one|two|few|many|other)$/;

/**
 * What a load of the project's copy (`loadProjectTexts`) gives every frame, built once: each file's text by path, the locale
 * entries' templates, and, per claim, the locale entries that hold it (literally or through a template).
 */
const SHARED = new WeakMap();
function sharedOf(texts) {
  if (!SHARED.has(texts)) {
    const entries = texts.entries ?? [];
    SHARED.set(texts, {
      fileText: new Map((texts.files ?? []).map((one) => [one.rel, one.text])),
      /* Per file, what the frames' scopes read of it (`fileInfo`), and the files it imports (`walkFrom`). */
      info: new Map(),
      imports: new Map(),
      templates: entries.map((entry) => [entry, fitPattern(entry.value)]).filter(([, pattern]) => pattern),
      holders: new Map(),
    });
  }
  return SHARED.get(texts);
}

/** The locale entries a claim is in, literally or through a template: few, and the same for every frame. */
function holdersOf(claim, texts) {
  const shared = sharedOf(texts);
  if (!shared.holders.has(claim)) {
    const literal = (texts.entries ?? []).filter((entry) => entry.value.includes(claim));
    const templated = shared.templates.filter(([entry, pattern]) => !literal.includes(entry) && pattern.test(claim)).map(([entry]) => entry);
    shared.holders.set(claim, [...literal, ...templated]);
  }
  return shared.holders.get(claim);
}

/** App code, where copy a component renders is written; documentation and data files are not. */
const CODE_FILE = /\.(?:tsx?|jsx?|mjs|cjs)$/;
/** A test or a fixture of one: its strings are what a test expects, not copy the app shows. */
const TEST_FILE = /(?:^|\/)(?:__tests__|__mocks__|tests?|e2e|fixtures?)\/|\.(?:test|spec|stories)\.[cm]?[jt]sx?$/;

/** Where in the shipped copy a claim still is: a locale file, else the first app code file holding it outside a comment, else null. */
function whereInProject(claim, texts) {
  const entry = holdersOf(claim, texts)[0];
  if (entry) return entry.file;
  /* A comment that quotes the words is no copy the app shows. */
  return (
    (texts.files ?? []).find((one) => (CODE_FILE.test(one.rel) || texts.stackFile?.(one.rel)) && !TEST_FILE.test(one.rel) && one.text.includes(claim) && stripComments(one.text).includes(claim))?.rel ?? null
  );
}

/** A file's text: from the loaded copy when it is there, else read. Empty for a file that is gone. */
function textOf(root, rel, texts) {
  const known = sharedOf(texts).fileText.get(rel);
  if (known !== undefined) return known;
  try {
    return readFileSync(path.join(root, rel), "utf8");
  } catch {
    return "";
  }
}

/**
 * What the stale-claims check reads of one file, worked out once however many frames reach it: its text and the text with
 * whitespace collapsed, the dotted names it holds (each from its last two segments up, so "copy.title" is there for
 * `t("product.copy.title")`), whether it sets a `keyPrefix`, its quoted single words, and the templates written in it.
 */
/** Named HTML character references a source writes words with, and what they draw. */
const ENTITY = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: "\u00a0", rsquo: "\u2019", lsquo: "\u2018", rdquo: "\u201d", ldquo: "\u201c", hellip: "\u2026", mdash: "\u2014", ndash: "\u2013", middot: "\u00b7", times: "\u00d7", copy: "\u00a9", reg: "\u00ae", trade: "\u2122" };

/** A source's text with its string and markup escapes written out: `\u2019`, `\u{1F600}`, `\x41`, `&rsquo;`, `&#8217;`, `&#x2019;`. */
export function unescapeSource(text) {
  const char = (code) => {
    try {
      return String.fromCodePoint(code);
    } catch {
      return null;
    }
  };
  return String(text ?? "")
    .replace(/\\u\{([0-9a-fA-F]{1,6})\}|\\u([0-9a-fA-F]{4})|\\x([0-9a-fA-F]{2})/g, (all, braced, four, two) => char(Number.parseInt(braced ?? four ?? two, 16)) ?? all)
    .replace(/&#x([0-9a-fA-F]{1,6});|&#(\d{1,7});|&([a-zA-Z]+);/g, (all, hex, dec, name) => (hex || dec ? (char(hex ? Number.parseInt(hex, 16) : Number(dec)) ?? all) : (ENTITY[name] ?? all)));
}

function fileInfo(root, rel, texts) {
  const shared = sharedOf(texts);
  if (!shared.info.has(rel)) {
    const text = textOf(root, rel, texts);
    let flat = null;
    let dotted = null;
    let quoted = null;
    let templates = null;
    let decoded = null;
    shared.info.set(rel, {
      text,
      /* The text with its escapes written out, as the page shows them: `didn\u2019t` and `didn&rsquo;t` are "didn’t" on screen. */
      decoded: () => (decoded ??= unescapeSource(text)),
      prefixed: text.includes("keyPrefix"),
      flat: () => (flat ??= collapse(text)),
      dotted: () => {
        if (!dotted) {
          dotted = new Set();
          for (const match of text.matchAll(/[A-Za-z0-9_$-]+(?:\.[A-Za-z0-9_$-]+)+/g)) {
            const parts = match[0].split(".");
            for (let at = 0; at <= parts.length - 2; at += 1) dotted.add(parts.slice(at).join("."));
          }
        }
        return dotted;
      },
      quoted: () => (quoted ??= new Set([...text.matchAll(/["'`]([A-Za-z0-9_$-]+)["'`]/g)].map((match) => match[1]))),
      templates: () => (templates ??= [...sourceTemplates(text), ...(joinsStrings(root, rel) ? joinedTemplates(text) : [])].map(fitPattern).filter(Boolean)),
    });
  }
  return shared.info.get(rel);
}

/**
 * The files a frame's sources reach, as `filesReachedFrom` in closure.mjs walks them (the same import pattern, the same
 * resolution, the same stops), with each file's imports worked out once per run: a canvas has hundreds of frames over the same
 * few hundred files, and walking each frame afresh costs a minute on a large one.
 */
function walkFrom(entries, root, texts, stopAt) {
  const shared = sharedOf(texts);
  const seen = new Set();
  const queue = [];
  const stopped = new Set(stopAt.map((rel) => path.join(root, rel)));
  for (const file of entries) {
    const at = path.join(root, file);
    if (existsSync(at) && !stopped.has(at)) queue.push(at);
  }
  for (const at of stopped) seen.add(at);
  while (queue.length > 0) {
    const file = queue.pop();
    if (seen.has(file)) continue;
    seen.add(file);
    if (!readsImports(file, root)) continue;
    if (!shared.imports.has(file)) {
      const next = [];
      const text = textOf(root, path.relative(root, file), texts);
      for (const match of text.matchAll(IMPORT_RE)) {
        const spec = match[1] ?? match[2];
        const found = spec ? resolveSpecifier(spec, file, root) : null;
        if (found) next.push(found);
      }
      /* A plain app's page names its script and stylesheet by `<script src>` and `<link href>`, as the capture's walk reads them. */
      next.push(...otherReferences(file, text, root));
      shared.imports.set(file, next);
    }
    for (const next of shared.imports.get(file)) if (!seen.has(next)) queue.push(next);
  }
  return [...seen].filter((at) => !stopped.has(at)).map((at) => path.relative(root, at)).sort();
}

const escapeRe = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * A template as a test that a claim is a piece of some text the template makes: "4 products" fits "Renaming changes it for all
 * {{count}} products", "Renaming changes it for all 5 products, 1 of them archived" does not (the template ends at "products").
 * The claim may begin inside the first literal part and end inside the last, and must hold at least four characters of the
 * template's own words and no more data than words (24 characters of data always allowed), so a claim that is mostly data fits
 * nothing. Null for a string with no placeholder. The preflight's general
 * check (`templateMatches`) is looser, a template's words anywhere in the claim; a changed frame's claims are held to this one.
 */
function fitPattern(template) {
  if (!HAS_PLACEHOLDER.test(template)) return null;
  const parts = collapse(template).split(SPLIT_PLACEHOLDER);
  if (parts.join("").trim().length < 4 || parts.some((part) => part.length > 300)) return null;
  const first = parts[0];
  const last = parts[parts.length - 1];
  /* Any ending of the first part: (?:(?:a)?b)?c for "abc"; any beginning of the last: a(?:b(?:c)?)? inside an optional group. */
  const ending = [...first].reduce((inner, char) => `(?:${inner})?${escapeRe(char)}`, "");
  const beginning = [...last].reduceRight((inner, char) => `${escapeRe(char)}(?:${inner})?`, "");
  const middle = parts.slice(1, -1).map(escapeRe).join("[\\s\\S]*?");
  const own = parts.slice(1, -1).join("").length;
  let pattern;
  try {
    pattern = new RegExp(`^(${first ? `(?:${ending})?` : ""})[\\s\\S]*?${parts.length > 2 ? `${middle}[\\s\\S]*?` : ""}(${last ? `(?:${beginning})?` : ""})$`);
  } catch {
    return null;
  }
  return {
    test(claim) {
      const text = collapse(claim);
      const match = pattern.exec(text);
      if (!match) return false;
      const words = match[1].length + match[2].length + own;
      /* What the placeholders stand for is data: a count, a code, a name. A claim mostly made of it (a whole sentence standing in
         for "{{count}}" of "{{count}} products") is not this template's text. */
      return words >= 4 && text.length - words <= Math.max(24, words);
    },
  };
}

/** Whether a file builds its copy by joining strings: a plain app's script, which has no JSX to hold its text. */
function joinsStrings(root, rel) {
  return /\.[cm]?js$/i.test(rel) && stackFacts(root).kind === "plain";
}

/** Where a slash starts a regular expression rather than a division: after nothing, an operator, an opening or a keyword. */
const REGEX_AFTER = /(?:^|[=(,:;!&|?{}[+\-*%<>~^]|\b(?:return|typeof|case|in|of|delete|void|throw|new|else|do))\s*$/;
const HOLE = "{x}";

/**
 * The templates a plain script writes by joining strings, as `fitPattern` reads a template: `usd(n) + ' left' + (more ? ' this
 * month' : '')` is "{x} left{x}", and a builder's children `['Name', req()]` are "Name{x}". Each literal joined by `+` (or sitting
 * in an array with something that is not a literal) is kept; every other operand, a call, a name or a bracketed expression, is a
 * hole, and its own inner joins are read as templates of their own. Comments, regular expressions and `${}` template literals
 * (`sourceTemplates`) are skipped. A rough reading of the text, never a parser: what it misses only leaves a claim to the page.
 */
function joinedTemplates(text) {
  const out = [];
  /* One level of brackets: the parts joined so far, the operand being read, and whether commas join (an array). */
  const level = (array) => ({ array, parts: [], operand: null, joined: false });
  const stack = [level(false)];
  const top = () => stack[stack.length - 1];
  const endOperand = (one) => {
    if (one.operand !== null) one.parts.push(one.operand);
    one.operand = null;
  };
  const endChain = (one) => {
    endOperand(one);
    const literals = one.parts.filter((part) => part !== HOLE);
    if (one.joined && one.parts.length > 1 && literals.length > 0 && literals.length < one.parts.length) out.push(one.parts.join("").replace(/(?:\{x\})+/g, HOLE));
    one.parts = [];
    one.joined = false;
  };
  const operand = (value) => {
    const one = top();
    one.operand = one.operand === null ? value : HOLE;
  };
  let at = 0;
  let before = "";
  while (at < text.length) {
    const char = text[at];
    const next = text[at + 1];
    if (/\s/.test(char)) {
      at += 1;
      continue;
    }
    if (char === "/" && next === "/") {
      const end = text.indexOf("\n", at);
      at = end === -1 ? text.length : end;
      continue;
    }
    if (char === "/" && next === "*") {
      const end = text.indexOf("*/", at + 2);
      at = end === -1 ? text.length : end + 2;
      continue;
    }
    if (char === "/" && REGEX_AFTER.test(before)) {
      let inClass = false;
      at += 1;
      while (at < text.length && text[at] !== "\n" && (text[at] !== "/" || inClass)) {
        if (text[at] === "\\") at += 1;
        else if (text[at] === "[") inClass = true;
        else if (text[at] === "]") inClass = false;
        at += 1;
      }
      at += 1;
      while (/[a-z]/i.test(text[at] ?? "")) at += 1;
      operand(HOLE);
      before = "x";
      continue;
    }
    if (char === "'" || char === '"' || char === "`") {
      let end = at + 1;
      let value = "";
      let templated = false;
      while (end < text.length && text[end] !== char) {
        if (text[end] === "\\") {
          value += text[end + 1] ?? "";
          end += 2;
          continue;
        }
        if (char !== "`" && text[end] === "\n") break;
        if (char === "`" && text[end] === "$" && text[end + 1] === "{") templated = true;
        value += text[end];
        end += 1;
      }
      at = end + 1;
      operand(templated ? HOLE : value);
      before = "x";
      continue;
    }
    if (char === "(" || char === "[" || char === "{") {
      /* A bracket after an operand is a call or an index: the operand becomes a hole. A bracket opening an operand is one. */
      operand(HOLE);
      stack.push(level(char === "["));
      before = char;
      at += 1;
      continue;
    }
    if (char === ")" || char === "]" || char === "}") {
      if (stack.length > 1) endChain(stack.pop());
      before = "x";
      at += 1;
      continue;
    }
    if (char === "+" && next !== "+" && next !== "=") {
      const one = top();
      endOperand(one);
      one.joined = true;
      before = "+";
      at += 1;
      continue;
    }
    if (char === "," && top().array) {
      const one = top();
      endOperand(one);
      one.joined = true;
      before = ",";
      at += 1;
      continue;
    }
    if (/[A-Za-z0-9_$.]/.test(char)) {
      let end = at;
      while (end < text.length && /[A-Za-z0-9_$.]/.test(text[end])) end += 1;
      operand(HOLE);
      before = text.slice(Math.max(0, at - 12), end);
      at = end;
      continue;
    }
    /* Anything else (a comma, a semicolon, a comparison, a condition) ends what was being joined at this level. */
    endChain(top());
    before = char;
    at += 1;
  }
  while (stack.length > 0) endChain(stack.pop());
  return out;
}

/** Templates written in code: template literals with `${x}`, and JSX text with `{x}` between tags. */
function sourceTemplates(text) {
  const out = [];
  for (const match of text.matchAll(/`([^`]{0,400}?\$\{[^`]{0,400}?)`/g)) out.push(collapse(match[1]));
  /* Text between two tags made of plain runs and `{...}` holes, never crossing a tag or a nested brace. */
  for (const match of text.matchAll(/>([^<>{}]{0,200}(?:\{[^{}<>]{0,200}\}[^<>{}]{0,200})+)</g)) out.push(collapse(match[1]).trim());
  return out;
}

/** The strings written in code: quoted strings and JSX text, for naming the closest one. */
function sourceStrings(text) {
  const out = [];
  for (const match of text.matchAll(/(["'`])((?:(?!\1)[^\\\n]|\\.){3,240})\1/g)) if (/[A-Za-z]{2}/.test(match[2])) out.push(match[2]);
  for (const match of text.matchAll(/>([^<>{}]{0,400}[A-Za-z]{2}[^<>{}]{0,400})</g)) out.push(collapse(match[1]).trim());
  return out;
}

/** A locale key path with a plural ending (`_other`) dropped from its last segment, as code names it. */
const keyParts = (key) => [...key.slice(0, -1), key[key.length - 1].replace(PLURAL_END, "")];

/**
 * Do these files name this locale key? Its path from the last two segments up ("copy.title" for `product.copy.title`) as a
 * whole dotted name in one of them, or, where one sets a `keyPrefix`, its last segment quoted.
 */
function keyNamedIn(key, infos) {
  if (key.length === 0) return false;
  const parts = keyParts(key);
  for (let at = parts.length - 2; at >= 0; at -= 1) {
    const name = parts.slice(at).join(".");
    if (infos.some((info) => info.dotted().has(name))) return true;
  }
  return infos.some((info) => info.prefixed) && infos.some((info) => info.quoted().has(parts[parts.length - 1]));
}

/**
 * What one frame's code says now, as described at `staleClaims`: `has(claim)`, and `closest(claim)`, the nearest string among
 * the files that changed (`changedFiles`, where a reworded claim's new words are) or, with none named, all its files. Built once
 * per file list and kept in `cache`, so frames that share their sources share the work.
 */
export function claimScope({ root, screen, declaration = {}, texts, cache = new Map(), changedFiles = null }) {
  const extra = JSON.stringify([screen.network ?? [], declaration.network ?? [], screen.steps ?? []]);
  const pin = pinnedState(screen.url);
  let scope;
  if (!screen.source?.length) {
    const key = "\u0000project";
    if (!cache.has(key)) cache.set(key, { has: (claim) => texts.source.includes(claim) || holdersOf(claim, texts).length > 0, files: [] });
    scope = cache.get(key);
  } else {
    const entries = [...screen.source, ...globalInputs(root)];
    if (pin)
      for (const spec of pinImports(root, pin)) {
        const file = resolveSpecifier(spec, path.join(root, PINS_FILE), root);
        if (file) entries.push(path.relative(root, file));
      }
    const key = JSON.stringify(entries);
    if (!cache.has(key)) cache.set(key, scopeOf(root, entries, texts));
    scope = cache.get(key);
  }
  const pinText = pin ? textOf(root, PINS_FILE, texts) : "";
  return {
    has: (claim) => extra.includes(claim) || (pinText !== "" && pinText.includes(claim)) || scope.has(claim),
    closest: (claim) => closestString(claim, poolOf(root, (changedFiles ?? scope.files).filter((rel) => holdsText(root, rel)), texts, cache)),
    inOtherCase: (claim) => scope.inOtherCase?.(claim) ?? null,
  };
}

/** The strings of a few files, and the locale strings they name: where the closest current string is looked for. */
function poolOf(root, files, texts, cache) {
  const key = `\u0000pool${JSON.stringify(files)}`;
  if (!cache.has(key)) {
    const infos = files.map((rel) => fileInfo(root, rel, texts));
    const named = (texts.entries ?? []).filter((entry) => keyNamedIn(entry.key, infos)).map((entry) => entry.value);
    cache.set(key, [...new Set([...named, ...infos.flatMap((info) => sourceStrings(info.text))])]);
  }
  return cache.get(key);
}

function scopeOf(root, entries, texts) {
  const files = walkFrom(entries, root, texts, [PINS_FILE, OPTION_REGISTRY_FILE]).filter((rel) => !rel.startsWith("design-canvas/core/") && holdsText(root, rel));
  const infos = files.map((rel) => fileInfo(root, rel, texts));
  const named = new Map();
  let strings = null;
  return {
    files,
    /** The string of these files that is the claim in another case (whitespace collapsed), or null. */
    inOtherCase(claim) {
      const wanted = collapse(claim).trim().toLowerCase();
      if (wanted.length < 2) return null;
      strings ??= infos.flatMap((info) => sourceStrings(info.text)).map((one) => collapse(one).trim());
      return strings.find((one) => one.toLowerCase() === wanted) ?? null;
    },
    has(claim) {
      if (infos.some((info) => info.text.includes(claim) || info.decoded().includes(claim))) return true;
      const flat = collapse(claim);
      if (infos.some((info) => info.flat().includes(flat))) return true;
      /* A locale string holding the claim, whose key this code names. */
      for (const entry of holdersOf(claim, texts)) {
        const id = entry.key.join(".");
        if (!named.has(id)) named.set(id, keyNamedIn(entry.key, infos));
        if (named.get(id)) return true;
      }
      return infos.some((info) => info.templates().some((pattern) => pattern.test(claim) || pattern.test(flat)));
    },
  };
}

/** Character pairs of a string, as a multiset, for the closeness score. */
function pairsOf(text) {
  const out = new Map();
  for (let at = 0; at < text.length - 1; at += 1) {
    const pair = text.slice(at, at + 2);
    out.set(pair, (out.get(pair) ?? 0) + 1);
  }
  return out;
}

/**
 * The string in `pool` nearest to `claim`, or null when none is near: the share of character pairs they have in common (Dice),
 * compared without case or closing punctuation and with a template's placeholders taken out. Near is 0.6 or more, so an
 * unrelated string is never offered as the fix.
 */
export function closestString(claim, pool) {
  const wanted = loose(claim);
  const mine = pairsOf(wanted);
  const size = Math.max(0, wanted.length - 1);
  let best = null;
  let score = 0.6;
  for (const one of pool ?? []) {
    if (typeof one !== "string" || one === claim) continue;
    const text = loose(one.replace(SPLIT_PLACEHOLDER, ""));
    if (text.length < 2 || text.length > wanted.length * 3 + 20) continue;
    const theirs = pairsOf(text);
    let shared = 0;
    for (const [pair, count] of theirs) shared += Math.min(count, mine.get(pair) ?? 0);
    const dice = (2 * shared) / (size + text.length - 1);
    if (dice > score) {
      score = dice;
      best = one;
    }
  }
  return best;
}

/* ------------------------------------------------------------------ what the project ships */

const SKIP_DIRS = new Set(["node_modules", ".git", ".next", ".next-canvas", "dist", "build", "coverage", ".turbo", "design-canvas", ".vercel", ".expo", "ios", "android"]);
const TEXT_FILE = /\.(?:tsx?|jsx?|mjs|cjs|json|mdx?)$/i;

/**
 * Whether a file can hold the copy a screen shows: code, locale and document files (`TEXT_FILE`), and the files the project's
 * stack writes its screens in besides (`sourceExts`: a plain app's pages, a Vue or Svelte component), never a stylesheet.
 */
function holdsText(root, rel) {
  if (TEXT_FILE.test(rel)) return true;
  const exts = stackFacts(root).sourceExts;
  return exts.length > 0 && exts.some((ext) => rel.toLowerCase().endsWith(ext.toLowerCase()));
}

/** Two letters in a row: a claim without them is data (a count, an amount, a year), never copy a file holds. */
const WORDS = /\p{L}{2}/u;
const MAX_FILE_BYTES = 600 * 1024;
const MAX_TOTAL_BYTES = 60 * 1024 * 1024;

/** Walk the project for files matching a test, skipping what is never shipped copy. Bounded in depth and in size. */
function walk(root, test, { depth = 8 } = {}) {
  const out = [];
  const visit = (dir, level) => {
    let entries = [];
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name.startsWith(".next") || SKIP_DIRS.has(entry.name)) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (level < depth) visit(full, level + 1);
      } else if (test(full, entry.name, dir)) out.push(full);
    }
  };
  visit(root, 0);
  return out;
}

/** Locale files the project ships, when none are named: `en.json`, `en-US.json`, or any JSON in a folder called `en`. */
export function detectLocales(root) {
  return walk(root, (full, name, dir) => /^en([-_][a-z]{2})?\.json$/i.test(name) || (name.endsWith(".json") && path.basename(dir) === "en"), { depth: 5 });
}

/**
 * The project's shipped copy: the locale strings, and the source as text. Returns what was read, so a run can say which
 * files it judged against. Unreadable and oversized files are skipped rather than failing a check of the copy.
 */
export function loadProjectTexts(root, localeFiles) {
  const locale = [];
  /* The same strings with their key paths and files, for the check of a changed frame (`staleClaims`). */
  const entries = [];
  for (const file of localeFiles) {
    try {
      const rel = path.relative(root, file).split(path.sep).join("/");
      for (const entry of flattenLocaleEntries(JSON.parse(readFileSync(file, "utf8")))) {
        locale.push(entry.value);
        entries.push({ ...entry, file: rel });
      }
    } catch {
      /* A locale that does not parse is reported by the caller as a file it could not read. */
    }
  }
  const pieces = [];
  const files = [];
  let total = 0;
  for (const file of walk(root, (full, name) => holdsText(root, name))) {
    let size = 0;
    try {
      size = statSync(file).size;
    } catch {
      continue;
    }
    if (size > MAX_FILE_BYTES || total + size > MAX_TOTAL_BYTES) continue;
    try {
      const text = readFileSync(file, "utf8");
      pieces.push(text);
      files.push({ rel: path.relative(root, file).split(path.sep).join("/"), text });
      total += size;
    } catch {
      /* skipped */
    }
  }
  return { locale, entries, files, source: pieces.join("\u0000"), sourceFiles: pieces.length, stackFile: (rel) => !TEXT_FILE.test(rel) && holdsText(root, rel) };
}

/** Which of the named locale files exist, and which do not: a setting that points at nothing is a finding, not a silence. */
export function checkLocaleFiles(files) {
  return { present: files.filter((file) => existsSync(file)), missing: files.filter((file) => !existsSync(file)) };
}

/* ------------------------------------------------------------------ where Open lands */

/**
 * Open is derived, never written. A frame's Open link comes from its own route plus a pin (`state`), or from its steps and network
 * rules, which the canvas server replays on that route. A hand-written link (`opens`) is a second address beside the one the
 * picture was taken at, and nothing proves it lands on the picture: the live Open pass visits the frame's route. So any `opens` is a
 * failure, on every frame, whatever the link says.
 */
export function handWrittenOpens(screens) {
  return (screens ?? [])
    .filter((screen) => screen.opens !== undefined && screen.opens !== null)
    .map(
      (screen) =>
        `${screen.id}: its Open link is written by hand (opens: ${JSON.stringify(screen.opens)}), and nothing proves it lands on the picture. ` +
        `Open comes only from the frame's route plus a pin, steps or network rules: reach this state that way, and delete opens`,
    );
}

/**
 * Open that lands short of the picture. A frame reached by steps or network rules shows a state its route alone does not, and its
 * Open reaches that state only through the canvas server's replay (tool/server/proxy.mjs). A pinned frame with presses too: the
 * capture presses them on the pinned page, so its pin alone is the page before them. Where nothing replays (the canvas served on
 * the app's own address), the button opens the route, or the pin, while the picture shows another state: a failure, never a
 * note, because a reviewer who presses Open sees a different screen from the one they commented on. `replays` says whether this
 * canvas's Open goes through the canvas server. Frozen history and explanations have no live Open.
 */
export function bareOpens(screens, { replays }) {
  if (replays) return [];
  return (screens ?? [])
    .filter((screen) => screen.route && !screen.frozen && !screen.explain && (screen.opens === undefined || screen.opens === null))
    .filter((screen) => screen.steps?.length || (!screen.state && screen.network?.length))
    .map((screen) => {
      if (screen.state)
        return (
          `${screen.id}: its Open lands on the pinned state "${screen.state}" of ${screen.route} without its presses while the picture shows the page after them, and nothing replays them here ` +
          `(the canvas is served on the app's own address): open the canvas from its own server (serve.mjs), where Open replays the frame`
        );
      const how = [screen.steps?.length ? "steps" : null, screen.network?.length ? "network rules" : null].filter(Boolean).join(" and ");
      return (
        `${screen.id}: its Open lands on the bare route ${screen.route} while the picture shows a state reached by ${how}, and nothing replays them here ` +
        `(the canvas is served on the app's own address): open the canvas from its own server (serve.mjs), where Open replays the frame, or pin the state`
      );
    });
}
