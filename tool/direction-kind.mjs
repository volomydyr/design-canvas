/**
 * design-canvas — what a direction of an exploration is, decided once per map and said in design words.
 *
 * Two kinds:
 *   "new design"   each direction is a completely new design: its own structure and its own visual world (type, colors, icons,
 *                  containers), built after a named reference
 *   "restructure"  each direction is a different structure inside the product's own look: the product's type, colors and parts
 *
 * What the person asked for decides: the map's `kind`, written from their words. With nothing said, the product decides: a
 * product with a design system of its own gets "restructure", one without gets "new design".
 *
 * A product has a design system of its own (`designSystemOf`) when its code holds both:
 *   parts    shared interface parts as files of their own, at least `FEWEST_PARTS` of the common kinds (a button, a card, a
 *            field, a dialog, a tab bar...), in a components, ui or design-system folder, or a design system document
 *            (DESIGN.md, a Storybook setup)
 *   tokens   its colors, type and spacing named once and reused: at least `FEWEST_TOKENS` custom properties, or a theme in a
 *            Tailwind config, or a tokens file
 * A page of hand-written CSS classes and variables (a plain HTML app) has tokens but no parts: it gets "new design".
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

/** The two kinds, as the map writes them. */
export const KINDS = ["new design", "restructure"];
/** The fewest shared parts, and the fewest named tokens, that make a design system. */
export const FEWEST_PARTS = 4;
export const FEWEST_TOKENS = 8;

/** The common kinds of interface part, by the words a part's file is named with. */
const PART_NAMES =
  /^(?:button|btn|card|input|field|text-?field|textarea|select|dropdown|menu|dialog|modal|sheet|drawer|popover|tooltip|tabs?|tab-?bar|badge|chip|tag|avatar|checkbox|radio|switch|toggle|slider|table|list-?item|row|toast|alert|banner|icon|icon-?button|nav|navbar|navigation|header|footer|sidebar|segmented(?:-?control)?|pill|progress|spinner|skeleton|divider|label|link|stack|grid|section|panel|accordion|breadcrumbs?|pagination|stepper|empty-?state)$/i;
const PART_FOLDER = /(?:^|\/)(?:components?|ui|design-?system|ds|kit|primitives|elements)(?:\/|$)/i;
const SOURCE = /\.(?:tsx|jsx|vue|svelte)$/;
const STYLE = /\.(?:css|scss|sass|less|pcss)$/;
const SKIP = new Set(["node_modules", "design-canvas", "dist", "build", "out", ".next", ".svelte-kit", ".nuxt", ".output", "coverage", ".git", ".canvas-build"]);

function walk(root, visit, dir = root, depth = 0) {
  if (depth > 8) return;
  let entries = [];
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (entry.name.startsWith(".") || SKIP.has(entry.name)) continue;
    const at = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(root, visit, at, depth + 1);
    else if (entry.isFile()) visit(path.relative(root, at).split(path.sep).join("/"), at);
  }
}

/**
 * Whether the project has a design system of its own, and what it was read from: `{ has, parts, tokens, document }`, `parts`
 * the part files found, `tokens` how many tokens, `document` a design system document when there is one.
 */
export function designSystemOf(root) {
  const parts = [];
  let tokens = 0;
  let theme = false;
  walk(root, (rel, full) => {
    /* A part's own name, without the prefix a base component often carries ("AppButton", "BaseCard", "UiDialog"). */
    const base = path
      .basename(rel)
      .replace(/\.[^.]+$/, "")
      .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
      .replace(/^(?:app|base|ui|the|my|v)-(?=[a-z])/i, "");
    if (SOURCE.test(rel) && PART_FOLDER.test(rel) && PART_NAMES.test(base)) parts.push(rel);
    if (STYLE.test(rel) || /\.html?$/.test(rel)) {
      try {
        if (statSync(full).size < 2_000_000) tokens += (readFileSync(full, "utf8").match(/(?:^|[\s;{])--[\w-]+\s*:/g) ?? []).length;
      } catch {
        /* unreadable: no tokens from it */
      }
    }
    if (/^tailwind\.config\.[cm]?[jt]s$/.test(path.basename(rel))) {
      try {
        theme ||= /\btheme\s*:\s*\{[\s\S]*\b(?:colors|fontFamily)\b/.test(readFileSync(full, "utf8"));
      } catch {
        /* unreadable */
      }
    }
    if (/(?:^|\/)(?:design-?)?tokens?\.(?:json|ts|js)$/i.test(rel)) theme = true;
  });
  const document = ["DESIGN.md", ".storybook"].find((one) => existsSync(path.join(root, one))) ?? null;
  const uniqueParts = [...new Set(parts.map((one) => path.basename(one).replace(/\.[^.]+$/, "").toLowerCase().replace(/^(?:app|base|ui|the|my|v)(?=[a-z]{3})/, "")))];
  const named = tokens >= FEWEST_TOKENS || theme;
  return { has: Boolean(document) || (uniqueParts.length >= FEWEST_PARTS && named), parts: parts.slice(0, 12), partCount: uniqueParts.length, tokens, theme, document };
}

/**
 * The kind of the map's directions: `{ kind, from, line }`. `from` is "asked" when the map's `kind` says it (written from the
 * person's words), else "product"; `line` says it in design words, for the agent to tell the reviewer.
 */
export function directionKind({ map, root }) {
  const asked = typeof map?.kind === "string" ? map.kind.trim().toLowerCase() : null;
  if (asked && KINDS.includes(asked))
    return {
      kind: asked,
      from: "asked",
      line:
        asked === "new design"
          ? "Each direction is a completely new design, as asked: its own structure and its own type, colors, icons and containers, after its reference."
          : "Each direction is a new structure inside the product's own look, as asked: the product's type, colors and parts stay.",
    };
  const system = designSystemOf(root);
  if (system.has)
    return {
      kind: "restructure",
      from: "product",
      system,
      line: `Each direction is a new structure inside the product's own look: nothing in the ask says otherwise, and the product has a design system of its own (${system.document ? system.document : `${system.partCount} shared parts and its named colors and type`}). Ask the reviewer for "a completely new design" to change the look too.`,
    };
  return {
    kind: "new design",
    from: "product",
    system,
    line: `Each direction is a completely new design, with its own structure and its own type, colors, icons and containers: nothing in the ask says otherwise, and the product has no design system of its own (${system.partCount} shared part files). Ask the reviewer for "a restructure in today's look" to keep the look.`,
  };
}

/** The map's `kind`, checked: one of the two kinds, or left out. */
export function kindProblems(map) {
  if (map?.kind === undefined) return [];
  return KINDS.includes(String(map.kind).trim().toLowerCase())
    ? []
    : [`"kind" is "new design" (each direction its own structure and visual world) or "restructure" (each direction a new structure in the product's look), as the person asked, or is left out`];
}
