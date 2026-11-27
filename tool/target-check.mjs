/**
 * design-canvas: the press targets a reshoot depends on, looked up in the code before a browser starts.
 *
 * A step presses a control by its exact accessible name or by `css=<selector>`, and an edge's `origin` names the control by its
 * visible text or a selector. A rename or a control moved into a menu leaves the declaration pointing at nothing, and the capture
 * finds out frame by frame, minutes later. The preflight's live path (`preflight.mjs --live`, run by every round before its
 * capture) looks each target up the way it looks up claims: in the locale strings, in a template a locale string fills, and in
 * the source text. What is found nowhere is printed as one note. A warning only: a name built at run time (from data, from an
 * icon's label) is not in any file and shows here too.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { templateMatches } from "./preflight-rules.mjs";

/** The step types whose value is a control to press or read, by name or `css=` selector. */
const CONTROL_STEPS = ["click", "fill", "hover", "scroll", "waitFor"];
const CSS = "css=";

/**
 * Every press target of the frames: each step's control (`click`, `fill`, `hover`, `scroll`, `waitFor`), `press.on`, a
 * `closeWelcome` that names its button, a `within` scope (a selector), and each edge `origin` that starts on the frame. A frame of
 * another app (`app`) ships that app's code, and an explanation or frozen frame is never captured again, so theirs are left out.
 * Returns `[{ screen, field, target }]`, `field` the step type or `origin to <frame>`.
 */
export function pressTargets(screens) {
  const out = [];
  for (const screen of screens ?? []) {
    if (screen.explain || screen.frozen || screen.app) continue;
    const add = (field, target) => {
      if (typeof target === "string" && target.trim()) out.push({ screen: screen.id, field, target });
    };
    for (const step of Array.isArray(screen.steps) ? screen.steps : []) {
      if (!step || typeof step !== "object") continue;
      for (const type of CONTROL_STEPS) if (type in step) add(type, step[type]);
      if ("press" in step) add("press.on", step.on);
      if (typeof step.closeWelcome === "string") add("closeWelcome", step.closeWelcome);
      if (typeof step.within === "string" && step.within.trim()) add("within", `${CSS}${step.within.trim()}`);
    }
    for (const edge of Array.isArray(screen.origins) ? screen.origins : []) add(`origin to ${edge.to}`, edge.origin);
  }
  return out;
}

/**
 * The words of a selector that the code must contain: attribute values (or the attribute's name when it has no value), ids and
 * class names. Tag names, combinators and pseudo-classes with their arguments say nothing about this project's code. An empty
 * list means the selector cannot be checked this way, and it is not reported.
 */
export function cssTokens(selector) {
  let text = String(selector ?? "").trim();
  if (text.startsWith(CSS)) text = text.slice(CSS.length);
  const tokens = [];
  /* Attribute tests first, then taken out, so their values are not read as ids or classes. */
  text = text.replace(/\[\s*([\w:-]+)\s*(?:[~|^$*]?=\s*(?:"([^"]*)"|'([^']*)'|([^\]\s]+)))?\s*[is]?\s*\]/g, (_, name, double, single, bare) => {
    const value = double ?? single ?? bare;
    tokens.push(value === undefined ? name : value);
    return " ";
  });
  /* A pseudo-class's argument (`:nth-child(2)`, `:has-text("Go")`) is not a name in the code. */
  text = text.replace(/\((?:[^()]|\([^()]*\))*\)/g, " ");
  for (const match of text.matchAll(/([#.])((?:[\w-]|\\.)+)/g)) tokens.push(match[2].replace(/\\(.)/g, "$1"));
  return tokens.filter((token) => token.trim() && !/^\d+$/.test(token));
}

/**
 * The targets the code does not have. A name is found when a locale string holds it, a locale template produces it, or the source
 * holds it literally; a selector, when the source holds every one of its words (`cssTokens`). Each answer is worked out once.
 */
export function missingTargets({ targets, locale, source }) {
  const localeText = (locale ?? []).join("\u0000");
  const text = String(source ?? "");
  const known = new Map();
  const found = (target) => {
    if (known.has(target)) return known.get(target);
    let result;
    if (target.startsWith(CSS)) result = cssTokens(target).every((token) => text.includes(token));
    else result = localeText.includes(target) || text.includes(target) || (locale ?? []).some((one) => templateMatches(one, target));
    known.set(target, result);
    return result;
  };
  return (targets ?? []).filter((one) => !found(one.target));
}

/** How many missing targets the note names before it counts the rest. */
const SHOWN = 10;

/**
 * The preflight's note for the frames about to be captured (`only`, or every frame when none is named): the press targets found
 * nowhere in the code, each with its frame, or null when every one is found.
 */
export function targetNote({ screens, only = [], locale, source }) {
  const frames = only.length > 0 ? (screens ?? []).filter((screen) => only.includes(screen.id)) : screens;
  const missing = missingTargets({ targets: pressTargets(frames), locale, source });
  if (missing.length === 0) return null;
  const named = missing.slice(0, SHOWN).map((one) => `${one.screen}: ${one.field} ${JSON.stringify(one.target)}`);
  return (
    `${missing.length} press target(s) found nowhere in the source or the locale files, so the capture may fail to press them ` +
    `(a warning: a name built at run time from data shows here too): ${named.join("; ")}${missing.length > SHOWN ? `; and ${missing.length - SHOWN} more` : ""}`
  );
}
