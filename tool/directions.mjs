/**
 * design-canvas — one plan per direction: the source an exploration's per-page plans are written from.
 *
 *   explore-map.mjs --canvas <slug> --from-directions    checks design-canvas/project/explore/<slug>/directions.json and writes
 *                                                        each page's `plan` entries into the question map from it
 *
 * A direction (one option file name across every page of the map) says once what holds on every page, and per page only what
 * differs there, so five directions over three pages are five plans to write, not fifteen:
 *
 *   {
 *     "build": "<optional: the shell command that rebuilds the app after a direction's files change, run in the project root>",
 *     "directions": [
 *       {
 *         "id": "1-ledger", "label": "Categories in one table", "note": "Every category in one table",
 *         "lookName": "<optional: the name the app's look switch knows it by; the id without its number when left out>",
 *         "differs": "<what this direction does that the others do not>",
 *         "references": [{ "ref": "<kept picture>", "of": "<which screen of which product>", "takes": "<what is taken>", "page": "<question id, when it is for one page>" }],
 *         "look": { "case", "font", "icons", "illustrations", "color" },
 *         "reuse": [{ "what", "file" }],
 *         "edges": ["<an edge case every page covers>"],
 *         "foundation": {   (optional)
 *           "type": { "display", "title", "heading", "body", "secondary", "caption" } (CSS px), "weights": { <role>: 100 to 900 } optional,
 *           "margin": <px from the screen's side edges>, "spacing": [<ascending steps>], "radius": [<one to three corners>],
 *           "colors": { "ground", "surface", "text", "textSecondary", "accent", "onAccent", optional "positive", "negative",
 *                       "warning", "surfaces": { <name>: <color> }, "textOn": { <name>: <color> } }   (hex colors)
 *         },
 *         "pages": {
 *           "<question id>": { "answers": "<one line>", "screen": [{ "part", "does" }], "states": { "<state id>": "<how it shows>" }, "edges": ["<optional, this page's own>"] }
 *         }
 *       }
 *     ]
 *   }
 *
 * Each page's plan entry is the direction's shared parts with that page's own, in today's format (`option`, `from`, `answers`,
 * `differs`, `screen`, `states`, `edges`, `reuse`, `references`, `look`), so `--check`, `--print`, `--plan` and the round read it
 * as they read a plan written by hand. A reference with `page` (or `pages`) goes into those pages' plans only; one without goes
 * into every page's; every page needs at least one, since a direction is built only from reference pictures. The checks are the
 * map's own (`planProblems`), each
 * refusal named by direction and page.
 *
 * A direction may also carry a foundation, optional: the text sizes, the side margin, the spacing scale, the corners and the colors
 * its builder uses and invents none of (`foundationProblems`, checked here with no browser when one is given; `foundationCss`, the
 * ready block the brief hands the builder; `foundationOf`, the values a later check compares the built screens with).
 *
 * At the go, `--go` writes every option file from the directions (`optionFilePlan`, `writeOptionFiles`): on a plain
 * app each file only switches the direction's look on, so nothing in it is a design decision.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import path from "node:path";

import { contrastRatio, fixColor, hexOf } from "./craft-check.mjs";

export const directionsFile = (canvasDir, slug) => path.join(canvasDir, "project", "explore", slug, "directions.json");

/** A direction's id: its option file's name without the extension ("1-ledger"). */
export const DIRECTION_ID = /^\d+-[a-z0-9]+(?:-[a-z0-9]+)*$/;
/** The name a look switch knows a direction by: lowercase letters, digits and dashes, a letter first. */
export const LOOK_NAME = /^[a-z][a-z0-9-]*$/;
/** A direction's look name: its own `lookName`, else its id without the number, as the other tools read an option without one. */
export const lookNameOf = (one) => (typeof one?.lookName === "string" && one.lookName ? one.lookName : String(one?.id ?? "").replace(/^\d+-/, ""));
/** The parts a direction holds once, for every page. */
export const SHARED_PARTS = ["differs", "references", "look", "reuse"];
/** The parts each page holds of its own. */
export const PAGE_PARTS = ["answers", "screen", "states"];

/** The directions file as `{ directions, file }`, or `{ error }` in one plain line. */
export function readDirections(canvasDir, slug) {
  const file = directionsFile(canvasDir, slug);
  const shown = path.join("design-canvas", "project", "explore", slug, "directions.json");
  if (!existsSync(file)) return { error: `there is no ${shown}: write it first (one entry per direction, its shared parts once and each page's own parts under "pages")` };
  let parsed;
  try {
    parsed = JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    return { error: `${shown} is not valid JSON: ${String(error.message).split("\n")[0]}` };
  }
  const directions = Array.isArray(parsed) ? parsed : parsed?.directions;
  if (!Array.isArray(directions) || directions.length === 0) return { error: `${shown} holds no directions: write { "directions": [ ... ] }, one entry per direction` };
  const build = Array.isArray(parsed) ? undefined : parsed.build;
  if (build !== undefined && (typeof build !== "string" || !build.trim()))
    return { error: `${shown}: "build" is the shell command that rebuilds the app after a direction's files change, run in the project root ("python3 build.py"), or left out` };
  return { directions, file, build: build?.trim() ?? null };
}

const numberOf = (id) => Number(/^\d+/.exec(String(id ?? ""))?.[0] ?? Number.MAX_SAFE_INTEGER);

/**
 * A direction's references that belong on one page: those that name it, and those that name no page. Their page marks are dropped.
 */
function referencesFor(references, page) {
  if (!Array.isArray(references)) return references;
  const mine = references
    .filter((ref) => {
      if (!ref || typeof ref !== "object") return true;
      const pages = [...(typeof ref.page === "string" ? [ref.page] : []), ...(Array.isArray(ref.pages) ? ref.pages : [])];
      return pages.length === 0 || pages.includes(page);
    })
    .map((ref) => {
      if (!ref || typeof ref !== "object") return ref;
      const { page: one, pages: many, ...rest } = ref;
      void one;
      void many;
      return rest;
    });
  return mine;
}

/** The question's reference a direction's reference names: the same text, or a kept picture of that name. */
function questionReference(question, ref, slug) {
  const name = typeof ref?.ref === "string" ? ref.ref.trim() : "";
  if (!name) return null;
  const list = (question.references ?? []).filter((one) => typeof one === "string");
  return list.find((one) => one === name || one === `design-canvas/evidence/${slug}/${name}` || one.endsWith(`/${name}`)) ?? null;
}

/* ------------------------------------------------------------------ where each named asset was found */

/** Typefaces Impeccable lists as overused: a direction's font is one of them only when the person named it. */
export const OVERUSED_FONTS = ["Inter", "Roboto", "Fraunces", "Geist", "Plus Jakarta Sans", "Space Grotesk"];
const HTTP = /^https?:\/\/[^\s/]+\.[^\s]+$/i;
const meaningful = (text) => new Set(String(text ?? "").toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((word) => word.length > 2 && !["the", "and", "from", "for", "every", "icon", "icons", "font", "fonts", "google", "with", "set", "pack"].includes(word)));
const shares = (a, b) => [...meaningful(a)].some((word) => meaningful(b).has(word));

/** The assets a look names, by key: its font, its icons, and its illustrations unless it says none. */
export function namedAssets(look) {
  const keys = ["font", "icons"];
  if (typeof look?.illustrations === "string" && look.illustrations.trim() && !/^\s*none\b/i.test(look.illustrations)) keys.push("illustrations");
  return keys.filter((key) => typeof look?.[key] === "string" && look[key].trim());
}

/** The overused typeface a font line names, or null. */
export function overusedFont(text) {
  const line = String(text ?? "");
  return OVERUSED_FONTS.find((name) => new RegExp(`(^|[^\\p{L}])${name.replace(/ /g, "\\s+")}(?![\\p{L}])`, "iu").test(line)) ?? null;
}

/**
 * Whether `found` is a file or folder inside the project at `root` (relative to it, or absolute under it), where the product's own
 * icons or fonts live. The project folder itself, and anything outside it (through `..` or a link), is not.
 */
export function projectPathFound(found, root) {
  if (!root || typeof found !== "string" || !found.trim()) return false;
  try {
    const top = realpathSync(root);
    const at = path.resolve(top, found.trim());
    if (!existsSync(at)) return false;
    const inside = path.relative(top, realpathSync(at));
    return inside !== "" && !inside.startsWith("..") && !path.isAbsolute(inside);
  } catch {
    return false;
  }
}

/**
 * Every reason a direction's look cannot say where its assets come from: `look.sources` holds one `{ what, found }` per asset it
 * names, `found` the http(s) address of the page it was found on, or, for the product's own assets, their file or folder inside
 * the project at `root` (`projectPathFound`); an overused typeface needs `"asked": true` on its entry.
 */
export function sourceProblems(direction, { root = null } = {}) {
  const who = `direction ${direction?.id ?? "?"}`;
  const look = direction?.look;
  if (!look || typeof look !== "object" || Array.isArray(look)) return [];
  const out = [];
  const assets = namedAssets(look);
  const sources = look.sources;
  if (!Array.isArray(sources) || sources.length === 0) {
    out.push(`${who}: "look" has no "sources": one { "what": "<the name>", "found": "<the address of the page where it was found>" } for each of its ${assets.join(", ")}, from the research subagent's answer`);
    return out;
  }
  for (const [at, one] of sources.entries()) {
    if (!one || typeof one !== "object" || typeof one.what !== "string" || !one.what.trim()) out.push(`${who}: look.sources entry ${at + 1} is { "what": "<the name>", "found": "<URL>" }`);
    else if (typeof one.found !== "string" || !(HTTP.test(one.found.trim()) || projectPathFound(one.found, root)))
      out.push(
        `${who}: look.sources "${one.what}" has "found" ${JSON.stringify(one.found ?? null)}: give the http(s) address of the page where it was found, ` +
          `or, for the product's own asset, the path of its file or folder inside the project`,
      );
  }
  for (const key of assets) if (!sources.some((one) => typeof one?.what === "string" && shares(one.what, look[key]))) out.push(`${who}: look.sources names nothing for its ${key} ("${look[key]}"): add { "what": "<its name>", "found": "<URL>" }`);
  /* A direction inside the product's own look keeps the product's typeface, whichever it is: the overused list applies to a new look. */
  const overused = look.case === "product look" ? null : overusedFont(look.font);
  if (overused && !sources.some((one) => one?.asked === true && overusedFont(one.what) === overused))
    out.push(`${who}: look.font is ${overused}, which Impeccable lists as an overused font (${OVERUSED_FONTS.join(", ")}): choose one from the research answer, or mark its sources entry "asked": true when the person named it`);
  return out;
}

/* ------------------------------------------------------------------ the foundation sheet */

/** The text roles a foundation sizes, largest first. */
export const TYPE_ROLES = ["display", "title", "heading", "body", "secondary", "caption"];
/** The colors every foundation names, and the ones it may add. */
export const CORE_COLORS = ["ground", "surface", "text", "textSecondary", "accent", "onAccent"];
export const STATUS_COLORS = ["positive", "negative", "warning"];
/** Each color's custom property in the block a builder starts its stylesheet with. */
const COLOR_VARS = { ground: "ground", surface: "surface", text: "text", textSecondary: "text-2", accent: "accent", onAccent: "on-accent", positive: "positive", negative: "negative", warning: "warning" };

/**
 * The values a foundation is held to. The type floors follow the platforms' own text styles; the spacing follows one 4-unit scale;
 * the contrast floors are WCAG's.
 */
export const FOUNDATION_RULES = {
  /** A screen this wide or narrower is a phone or tablet screen, in CSS px. */
  touchWidth: 1100,
  type: {
    touch: { body: 16, secondary: 14, caption: 12 },
    desktop: { body: 14, secondary: 13, caption: 12 },
    least: 12,
  },
  margin: { min: 16, max: 24 },
  spacing: { steps: [4, 8], unit: 4 },
  radius: 3,
  contrast: { text: 7, other: 4.5 },
};
const SOURCES = {
  typeTouch: "the phone's own text styles: iOS Body 17, Subhead 15, Footnote 13, Caption 12; Material 16, 14, 12; Impeccable: body under 12 px fails, 14 px at least for body content",
  typeDesktop: "Impeccable: body under 12 px fails, 14 px at least for body content",
  order: "one type scale, each role at least as large as the role under it",
  layout: "Impeccable layout: one spacing scale, 4-unit base",
  contrastText: "WCAG 2.2, 1.4.6: 7 to 1 for body text",
  contrastOther: "WCAG 2.2, 1.4.3: 4.5 to 1 for text",
};

/** A hex color (#rgb or #rrggbb) as `[r, g, b, 1]`, or null. */
export function colorOf(text) {
  const hit = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(String(text ?? "").trim());
  if (!hit) return null;
  const hex = hit[1].length === 3 ? [...hit[1]].map((c) => c + c).join("") : hit[1];
  return [0, 2, 4].map((at) => Number.parseInt(hex.slice(at, at + 2), 16)).concat(1);
}
const isPx = (value) => typeof value === "number" && Number.isFinite(value) && value > 0;
const ratio = (value) => `${(Math.floor(value * 100) / 100).toFixed(2)} to 1`;

/**
 * The nearest color of the same hue that reaches `need` against every one of `grounds`: each ground's fix is tried, then a fix of
 * that fix against the ground it still misses. Lowercase hex, or null.
 */
export function passingColor(color, grounds, need) {
  const passes = (candidate) => grounds.every((ground) => contrastRatio(candidate, ground) >= need);
  if (passes(color)) return hexOf(color);
  const tried = [];
  for (const ground of grounds) {
    const first = fixColor(color, ground, need);
    if (!first) continue;
    tried.push(first);
    for (const other of grounds) {
      const second = passes(first) ? first : fixColor(first, other, need);
      if (second && passes(second)) tried.push(second);
    }
  }
  const good = tried.filter(passes);
  if (good.length === 0) return null;
  const distance = (candidate) => candidate.slice(0, 3).reduce((sum, c, k) => sum + Math.abs(c - color[k]), 0);
  return hexOf(good.sort((a, b) => distance(a) - distance(b))[0]);
}

/** Whether an exploration's pages are drawn for touch: a phone or tablet page, or a screen 1100 px wide or narrower. */
export function touchExploration(map, pages = null) {
  const questions = (Array.isArray(map?.questions) ? map.questions : []).filter((one) => one && (!pages || pages.includes(one.id)));
  const small = (size) => Number.isFinite(size?.w) && size.w <= FOUNDATION_RULES.touchWidth;
  const touchDevice = (device) => device === "phone" || device === "tablet";
  if (touchDevice(map?.device) || small(map?.viewport)) return true;
  return questions.some((one) => touchDevice(one.device) || small(one.viewport));
}

/**
 * Every reason a direction's foundation cannot be built from, one line each: the value, the value needed, and where the rule comes
 * from. `touch` holds it to a phone's or tablet's floors.
 */
export function foundationProblems(direction, { touch = false } = {}) {
  const who = `direction ${direction?.id ?? "?"}`;
  const out = [];
  const say = (line) => out.push(`${who}: foundation ${line}`);
  const sheet = direction?.foundation;
  if (!sheet || typeof sheet !== "object" || Array.isArray(sheet)) {
    out.push(
      `${who}: "foundation" is missing: { "type": { ${TYPE_ROLES.map((role) => `"${role}"`).join(", ")} } in px, "margin", "spacing": [steps], "radius": [up to three], "colors": { ${CORE_COLORS.map((one) => `"${one}"`).join(", ")} } }`,
    );
    return out;
  }
  /* The text sizes. */
  const type = sheet.type && typeof sheet.type === "object" && !Array.isArray(sheet.type) ? sheet.type : null;
  if (!type) say(`"type" is { ${TYPE_ROLES.map((role) => `"${role}": <px>`).join(", ")} }`);
  else {
    const floors = touch ? FOUNDATION_RULES.type.touch : FOUNDATION_RULES.type.desktop;
    const source = touch ? SOURCES.typeTouch : SOURCES.typeDesktop;
    const where = touch ? "a phone or tablet screen" : "a desktop screen";
    for (const role of TYPE_ROLES) {
      const size = type[role];
      if (!isPx(size)) {
        say(`type.${role} is ${JSON.stringify(size ?? null)}: give it as a number of CSS px`);
        continue;
      }
      const need = floors[role] ?? FOUNDATION_RULES.type.least;
      if (size < need) say(`type.${role} is ${size} px; ${where} needs at least ${need} px (${source})`);
    }
    for (const [at, role] of TYPE_ROLES.entries()) {
      const below = TYPE_ROLES[at + 1];
      if (below && isPx(type[role]) && isPx(type[below]) && type[role] < type[below])
        say(`type.${role} is ${type[role]} px, smaller than type.${below} at ${type[below]} px; it needs at least ${type[below]} px (${SOURCES.order})`);
    }
    for (const key of Object.keys(type)) if (!TYPE_ROLES.includes(key)) say(`type names "${key}", which is no text role (${TYPE_ROLES.join(", ")})`);
    if (sheet.weights !== undefined) {
      const weights = sheet.weights && typeof sheet.weights === "object" && !Array.isArray(sheet.weights) ? sheet.weights : null;
      if (!weights) say(`"weights" is { <role>: <100 to 900> }, or left out`);
      else
        for (const [role, weight] of Object.entries(weights)) {
          if (!TYPE_ROLES.includes(role)) say(`weights names "${role}", which is no text role (${TYPE_ROLES.join(", ")})`);
          else if (!Number.isInteger(weight) || weight < 100 || weight > 900 || weight % 100 !== 0) say(`weights.${role} is ${JSON.stringify(weight)}: a weight is 100, 200 and so on up to 900`);
        }
    }
  }
  /* The side margin and the spacing scale. */
  const unit = FOUNDATION_RULES.spacing.unit;
  if (!isPx(sheet.margin)) say(`"margin" is the one distance in px from the screen's side edges where every block starts and ends`);
  else {
    const { min, max } = FOUNDATION_RULES.margin;
    if (touch && (sheet.margin < min || sheet.margin > max)) say(`margin is ${sheet.margin} px; a phone or tablet screen needs ${min} to ${max} px (${SOURCES.layout})`);
    if (sheet.margin % unit !== 0) say(`margin is ${sheet.margin} px; it needs a multiple of ${unit}, ${Math.max(unit, Math.round(sheet.margin / unit) * unit)} px (${SOURCES.layout})`);
  }
  const spacing = Array.isArray(sheet.spacing) ? sheet.spacing : null;
  const [fewest, most] = FOUNDATION_RULES.spacing.steps;
  if (!spacing || !spacing.every(isPx)) say(`"spacing" is the steps of one spacing scale in px, ascending ([4, 8, 12, 16, 24, 32])`);
  else {
    if (spacing.length < fewest || spacing.length > most) say(`spacing has ${spacing.length} step(s); it needs ${fewest} to ${most} (${SOURCES.layout})`);
    const off = spacing.filter((step) => step % unit !== 0);
    if (off.length) say(`spacing holds ${off.join(", ")} px; every step needs a multiple of ${unit}, ${off.map((step) => Math.max(unit, Math.round(step / unit) * unit)).join(", ")} px (${SOURCES.layout})`);
    if (spacing.some((step, at) => at > 0 && step <= spacing[at - 1])) say(`spacing is ${spacing.join(", ")}; it needs each step larger than the one before`);
  }
  const radius = Array.isArray(sheet.radius) ? sheet.radius : null;
  if (!radius || radius.length === 0 || !radius.every((one) => typeof one === "number" && Number.isFinite(one) && one >= 0))
    say(`"radius" is one to ${FOUNDATION_RULES.radius} corner values in px ([8, 16])`);
  else if (radius.length > FOUNDATION_RULES.radius) say(`radius holds ${radius.length} values; it needs at most ${FOUNDATION_RULES.radius}`);
  /* The colors, and the contrast of every pair a screen sets text in. */
  const colors = sheet.colors && typeof sheet.colors === "object" && !Array.isArray(sheet.colors) ? sheet.colors : null;
  if (!colors) {
    say(`"colors" is { ${CORE_COLORS.map((one) => `"${one}"`).join(", ")} } as hex colors, with optional ${STATUS_COLORS.map((one) => `"${one}"`).join(", ")}, "surfaces" and "textOn"`);
    return out;
  }
  const rgb = {};
  for (const key of [...CORE_COLORS, ...STATUS_COLORS]) {
    if (colors[key] === undefined && STATUS_COLORS.includes(key)) continue;
    rgb[key] = colorOf(colors[key]);
    if (!rgb[key]) say(`colors.${key} is ${JSON.stringify(colors[key] ?? null)}: give it as a hex color ("#1d4ed8")`);
  }
  const surfaces = colors.surfaces === undefined ? {} : colors.surfaces;
  const textOn = colors.textOn === undefined ? {} : colors.textOn;
  for (const [key, value] of [["surfaces", surfaces], ["textOn", textOn]])
    if (!value || typeof value !== "object" || Array.isArray(value)) say(`colors.${key} is { <name>: <hex color> }, or left out`);
  const pair = (key, color, grounds, need) => {
    if (!color || grounds.some(([, ground]) => !ground)) return;
    const low = grounds.filter(([, ground]) => contrastRatio(color, ground) < need);
    if (low.length === 0) return;
    const near = passingColor(color, grounds.map(([, ground]) => ground), need);
    const said = low.map(([name, ground]) => `${ratio(contrastRatio(color, ground))} on ${name}`).join(", ");
    say(`${key} ${hexOf(color)} is ${said}; it needs ${need} to 1${near ? `, the nearest of its hue that passes is ${near}` : ""} (${need >= 7 ? SOURCES.contrastText : SOURCES.contrastOther})`);
  };
  const both = [["ground", rgb.ground], ["surface", rgb.surface]];
  const { text: textNeed, other } = FOUNDATION_RULES.contrast;
  pair("colors.text", rgb.text, both, textNeed);
  pair("colors.textSecondary", rgb.textSecondary, both, other);
  pair("colors.onAccent", rgb.onAccent, [["accent", rgb.accent]], other);
  for (const key of STATUS_COLORS) if (colors[key] !== undefined) pair(`colors.${key}`, rgb[key], both, other);
  if (surfaces && typeof surfaces === "object" && textOn && typeof textOn === "object") {
    for (const [name, value] of Object.entries(surfaces)) {
      const ground = colorOf(value);
      if (!ground) say(`colors.surfaces.${name} is ${JSON.stringify(value)}: give it as a hex color`);
      if (textOn[name] === undefined) say(`colors.surfaces.${name} has no text color: add colors.textOn.${name}`);
    }
    for (const [name, value] of Object.entries(textOn)) {
      const color = colorOf(value);
      if (!color) say(`colors.textOn.${name} is ${JSON.stringify(value)}: give it as a hex color`);
      else if (surfaces[name] === undefined) say(`colors.textOn.${name} names no surface: add colors.surfaces.${name}`);
      else pair(`colors.textOn.${name}`, color, [[`surfaces.${name}`, colorOf(surfaces[name])]], other);
    }
  }
  return out;
}

/** What makes two foundations the same one: their type sizes, margin and colors. */
const foundationKey = (sheet) => JSON.stringify([TYPE_ROLES.map((role) => sheet?.type?.[role]), sheet?.margin, foundationColors(sheet)]);

/** Every color of a foundation as lowercase six-digit hex, in a fixed order, each once. */
function foundationColors(sheet) {
  const colors = sheet?.colors ?? {};
  const all = [
    ...[...CORE_COLORS, ...STATUS_COLORS].map((key) => colors[key]),
    ...Object.values(colors.surfaces && typeof colors.surfaces === "object" ? colors.surfaces : {}),
    ...Object.values(colors.textOn && typeof colors.textOn === "object" ? colors.textOn : {}),
  ];
  return [...new Set(all.map(colorOf).filter(Boolean).map(hexOf))];
}

/**
 * A direction's foundation values, for a check that compares built screens with them: `{ sizes, spacing, radius, colors, margin }`,
 * sizes and spacing ascending in px, colors lowercase hex. Null when the direction has no foundation.
 */
export function foundationOf(direction) {
  const sheet = direction?.foundation;
  if (!sheet || typeof sheet !== "object") return null;
  const numbers = (list) => (Array.isArray(list) ? list.filter((one) => typeof one === "number" && Number.isFinite(one)) : []);
  return {
    sizes: [...new Set(numbers(TYPE_ROLES.map((role) => sheet.type?.[role])))].sort((a, b) => a - b),
    spacing: [...new Set(numbers(sheet.spacing))].sort((a, b) => a - b),
    radius: [...new Set(numbers(sheet.radius))].sort((a, b) => a - b),
    colors: foundationColors(sheet),
    margin: typeof sheet.margin === "number" ? sheet.margin : null,
  };
}

/** The CSS custom properties of a foundation, in the block a builder starts its stylesheet with. `selector` scopes the look. */
export function foundationCss(direction, { selector } = {}) {
  const sheet = direction?.foundation;
  if (!sheet) return null;
  const scope = selector ?? `html[data-look="${lookNameOf(direction)}"]`;
  const px = (value) => `${value}px`;
  const lines = [];
  for (const role of TYPE_ROLES) if (sheet.type?.[role] !== undefined) lines.push(`--fs-${role}: ${px(sheet.type[role])};`);
  for (const role of TYPE_ROLES) if (sheet.weights?.[role] !== undefined) lines.push(`--fw-${role}: ${sheet.weights[role]};`);
  lines.push(`--margin: ${px(sheet.margin)};`);
  (sheet.spacing ?? []).forEach((step, at) => lines.push(`--s${at + 1}: ${px(step)};`));
  (sheet.radius ?? []).forEach((one, at) => lines.push(`--r${at + 1}: ${px(one)};`));
  const colors = sheet.colors ?? {};
  const hex = (value) => {
    const rgb = colorOf(value);
    return rgb ? hexOf(rgb) : String(value);
  };
  for (const key of [...CORE_COLORS, ...STATUS_COLORS]) if (colors[key] !== undefined) lines.push(`--c-${COLOR_VARS[key]}: ${hex(colors[key])};`);
  const slug = (name) => String(name).replace(/([a-z0-9])([A-Z])/g, "$1-$2").toLowerCase().replace(/[^a-z0-9-]+/g, "-");
  for (const [name, value] of Object.entries(colors.surfaces ?? {})) lines.push(`--c-surface-${slug(name)}: ${hex(value)};`);
  for (const [name, value] of Object.entries(colors.textOn ?? {})) lines.push(`--c-on-${slug(name)}: ${hex(value)};`);
  return [`${scope} {`, ...lines.map((one) => `  ${one}`), "}"].join("\n");
}

/**
 * The plan entries the directions make, by question id, in the directions' number order, and the problems found on the way, each
 * named by direction and part. `map` is the question map the entries go into. `touch` holds the foundations to a phone's or
 * tablet's floors; left out, it is read from the map's devices and sizes. `only` names the pages planned now; left out, every page.
 * `root` is the project, where a look's own assets may be found (`sourceProblems`).
 */
export function plansFromDirections(directions, map, { slug, touch, only = null, root = null } = {}) {
  const problems = [];
  const questions = (Array.isArray(map?.questions) ? map.questions : []).filter((one) => one && typeof one.id === "string");
  const ids = questions.map((one) => one.id);
  /* `only`: the page ids planned now (an exploration built in parts plans each later page when it is added). Every page of the map
     stays a known page, so a page planned ahead is no error and is left for its turn. */
  const now = Array.isArray(only) ? new Set(only) : null;
  const plannedNow = (page) => ids.includes(page) && (!now || now.has(page));
  const say = (who, line) => problems.push(`${who}: ${line}`);
  const seen = new Set();
  const looks = new Set();
  const valid = [];
  for (const [n, one] of directions.entries()) {
    const who = typeof one?.id === "string" && one.id ? `direction ${one.id}` : `direction ${n + 1}`;
    if (!one || typeof one !== "object" || Array.isArray(one)) {
      say(who, `is { "id", "label", "note", "differs", "references", "look", "reuse", "edges", "pages" }, with an optional "foundation"`);
      continue;
    }
    if (typeof one.id !== "string" || !DIRECTION_ID.test(one.id)) say(who, `"id" is its option file's name without the extension, a number and a name ("1-ledger"), the same on every page`);
    else if (seen.has(one.id)) say(who, `"id" is used by another direction: each direction is one option file name`);
    else seen.add(one.id);
    for (const key of ["label", "note"]) if (typeof one[key] !== "string" || !one[key].trim()) say(who, `"${key}" is empty: it is the option's ${key === "label" ? "name on the canvas" : "one line under its name"}`);
    if (one.lookName !== undefined && (typeof one.lookName !== "string" || !LOOK_NAME.test(one.lookName)))
      say(who, `"lookName" is the name the app's look switch knows this direction by, lowercase letters, digits and dashes ("ledger"), or left out`);
    else if (looks.has(lookNameOf(one))) say(who, `its look name "${lookNameOf(one)}" is another direction's: each direction is switched on by a name of its own`);
    else looks.add(lookNameOf(one));
    if (!Array.isArray(one.edges ?? [])) say(who, `"edges" lists the edge cases every page of it covers, each a sentence`);
    if (!one.pages || typeof one.pages !== "object" || Array.isArray(one.pages)) {
      say(who, `"pages" holds each page's own parts, by the map's question id (${ids.join(", ")}): { "answers", "screen", "states" }`);
      continue;
    }
    for (const page of Object.keys(one.pages)) if (!ids.includes(page)) say(who, `"pages" names "${page}", which is no question of the map (${ids.join(", ")})`);
    if (one.references !== undefined && !Array.isArray(one.references))
      say(who, `"references" lists the kept reference pictures it follows: a direction is built only from reference pictures`);
    if (one.referencesNote !== undefined) say(who, `"referencesNote" is no longer read: give every page a reference picture of its own ("page": "<question id>")`);
    for (const ref of Array.isArray(one.references) ? one.references : []) {
      const pages = [...(typeof ref?.page === "string" ? [ref.page] : []), ...(Array.isArray(ref?.pages) ? ref.pages : [])];
      for (const page of pages) if (!Object.hasOwn(one.pages, page)) say(who, `reference "${ref?.ref ?? "?"}" names the page "${page}", which this direction does not plan`);
    }
    for (const [page, own] of Object.entries(one.pages)) {
      if (!plannedNow(page)) continue;
      const where = `${who}, page ${page}`;
      if (!own || typeof own !== "object" || Array.isArray(own)) {
        say(where, `is { "answers": "<one line>", "screen": [{ "part", "does" }], "states": { "<state id>": "<how it shows>" } }`);
        continue;
      }
      if (typeof own.answers !== "string" || !own.answers.trim()) say(where, `"answers" is one line: how this direction answers what the reviewer asked of this page`);
      for (const key of SHARED_PARTS) if (own[key] !== undefined) say(where, `"${key}" is said once for the whole direction, beside "pages", not per page`);
    }
    valid.push(one);
  }
  /* Every direction plans the same pages: a page one direction has and another lacks would leave a section without it. */
  const planned = [...new Set(valid.flatMap((one) => (one.pages && typeof one.pages === "object" ? Object.keys(one.pages).filter(plannedNow) : [])))];
  for (const one of valid)
    for (const page of planned)
      if (one.pages && typeof one.pages === "object" && !Object.hasOwn(one.pages, page)) say(`direction ${one.id}`, `has no plan for the page "${page}", which the other directions plan: every direction covers the same pages`);
  /* A direction that gives a foundation has it held to the floors of the device its pages are drawn for, and each one its own. */
  const onTouch = typeof touch === "boolean" ? touch : touchExploration(map, planned.length ? planned : null);
  const sheets = new Map();
  for (const one of valid) {
    problems.push(...sourceProblems(one, { root }));
    if (one.foundation === undefined || one.foundation === null) continue;
    problems.push(...foundationProblems(one, { touch: onTouch }));
    if (!one.foundation || typeof one.foundation !== "object") continue;
    const key = foundationKey(one.foundation);
    if (sheets.has(key)) say(`direction ${one.id}`, `foundation has the same type sizes, margin and colors as direction ${sheets.get(key)}: each direction has a foundation of its own`);
    else sheets.set(key, one.id);
  }
  const ordered = [...valid].sort((a, b) => numberOf(a.id) - numberOf(b.id));
  const plans = {};
  for (const page of planned) {
    const question = questions.find((one) => one.id === page);
    if (Number.isInteger(question.options) && question.options !== ordered.length)
      problems.push(`page ${page}: the map says "options": ${question.options}, and directions.json holds ${ordered.length} direction(s): make them agree`);
    plans[page] = ordered.map((one) => {
      const own = one.pages?.[page] ?? {};
      const references = referencesFor(one.references, page);
      const entry = {
        option: one.id,
        answers: String(own.answers ?? "").replace(/\s+/g, " ").trim(),
        differs: one.differs,
        screen: own.screen,
        states: own.states,
        ...(Array.isArray(one.edges) || Array.isArray(own.edges) ? { edges: [...(Array.isArray(one.edges) ? one.edges : []), ...(Array.isArray(own.edges) ? own.edges : [])] } : {}),
        reuse: one.reuse,
        references,
        look: one.look,
      };
      /* A page the reviewer gave references for: the plan names the one it draws from, as the map's check asks. */
      if ((question.references ?? []).length > 0) {
        const from = (Array.isArray(references) ? references : []).map((ref) => questionReference(question, ref, slug)).find(Boolean);
        if (from) entry.from = from;
        else
          say(
            `direction ${one.id}, page ${page}`,
            `none of its references for this page is one of the page's "references" in the map: give the reference it takes here "page": "${page}" and name a picture the map lists for this page, or add that picture to the question's "references"`,
          );
      }
      return Object.fromEntries(Object.entries(entry).filter(([, value]) => value !== undefined));
    });
  }
  return { plans, problems, pages: planned, directions: ordered };
}

/**
 * The map's plan refusals said by direction and page: `budget, option 2 (2-statement): ...` becomes `2-statement (budget): ...`,
 * the same refusal on several pages is said once with all of them, and "option 3" inside a line names direction 3's id.
 */
export function byDirection(problems, map, ordered) {
  const idAt = (n) => ordered[n - 1]?.id ?? `option ${n}`;
  const grouped = new Map();
  const rest = [];
  for (const line of problems) {
    const hit = /^([a-z0-9][a-z0-9-]*), option (\d+)(?: \([^)]*\))?: ([\s\S]*)$/.exec(line);
    if (!hit || !(map.questions ?? []).some((one) => one.id === hit[1])) {
      rest.push(line);
      continue;
    }
    const said = hit[3].replace(/\boption (\d+)('s)?/g, (_, n, owner) => `${idAt(Number(n))}${owner ?? ""}`);
    const key = `${idAt(Number(hit[2]))}\n${said}`;
    if (!grouped.has(key)) grouped.set(key, []);
    grouped.get(key).push(hit[1]);
  }
  return [...[...grouped].map(([key, pages]) => {
    const [id, said] = key.split("\n");
    return `${id} (${pages.join(", ")}): ${said}`;
  }), ...rest];
}

/** The map with each planned page's `plan` replaced by the entries the directions make. */
export function mapWithPlans(map, plans) {
  return { ...map, questions: (map.questions ?? []).map((one) => (plans[one.id] ? { ...one, plan: plans[one.id] } : one)) };
}

/* ------------------------------------------------------------------ the option files, written at the go */

/** One option file on a plain app: it only switches the direction's look on, for each state the page names. */
export function lookOptionText({ label, note, look, states }) {
  const ids = states.length ? states : ["default"];
  const key = (id) => (/^[A-Za-z_$][\w$]*$/.test(id) ? id : JSON.stringify(id));
  return [
    `export const option = { label: ${JSON.stringify(label)}, note: ${JSON.stringify(note)} };`,
    `export const look = ${JSON.stringify(look)};`,
    `export const replace = "inside";`,
    `export const states = {`,
    ...ids.flatMap((id) => [
      `  ${key(id)}: ({ el, app }) => {`,
      `    app.look(${JSON.stringify(look)});`,
      `    const drawn = document.createDocumentFragment();`,
      `    drawn.append(...el.childNodes);`,
      `    return drawn;`,
      `  },`,
    ]),
    `};`,
    ``,
  ].join("\n");
}

/**
 * The option files the directions make, `{ files: [{ file, text, direction, page }] }`, or `{ problem }` in one plain line when the
 * project's options are not the kind this writes. `option` is the project's option record (`.js` on a plain app).
 */
export function optionFilePlan({ canvasDir, slug, map, directions, option }) {
  if ((option?.ext ?? ".tsx") !== ".js")
    return { problem: `option files are written at the go only on a plain HTML app, where each one switches a look on; this project's ${option?.ext ?? ".tsx"} options draw the design themselves, so each builder writes its own` };
  const files = [];
  const questions = (Array.isArray(map?.questions) ? map.questions : []).filter((one) => one && typeof one.id === "string");
  for (const one of [...directions].sort((a, b) => numberOf(a.id) - numberOf(b.id))) {
    if (!one || typeof one.id !== "string" || !DIRECTION_ID.test(one.id)) continue;
    const [, n, name] = /^(\d+)-(.+)$/.exec(one.id);
    for (const question of questions) {
      if (!one.pages || !Object.hasOwn(one.pages, question.id)) continue;
      const states = (question.states ?? []).map((state) => state?.id).filter((id) => typeof id === "string" && id);
      files.push({
        file: path.join(canvasDir, "project", "explore", slug, question.id, option.file(n, name)),
        text: lookOptionText({ label: String(one.label).trim(), note: String(one.note).trim(), look: lookNameOf(one), states }),
        direction: one.id,
        page: question.id,
      });
    }
  }
  return { files };
}

/**
 * Writes the planned option files: `{ written, same, kept }`. A file already holding the same text is left as it is (`same`); one
 * holding other text is never overwritten (`kept`), so a builder's or a person's edit survives a second go.
 */
export function writeOptionFiles(files) {
  const written = [];
  const same = [];
  const kept = [];
  for (const one of files) {
    if (existsSync(one.file)) {
      (readFileSync(one.file, "utf8") === one.text ? same : kept).push(one.file);
      continue;
    }
    mkdirSync(path.dirname(one.file), { recursive: true });
    writeFileSync(one.file, one.text);
    written.push(one.file);
  }
  return { written, same, kept };
}
