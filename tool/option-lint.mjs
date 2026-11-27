#!/usr/bin/env node
/**
 * design-canvas — the option check: an exploration option file that would break its round or redraw its screen is refused.
 *
 *   node <skill>/tool/option-lint.mjs --canvas <slug>              every option of the canvas's question map
 *   node <skill>/tool/option-lint.mjs --canvas <slug> --file <f>   one file (the hook runs this on an edit, on the new text)
 *   node <skill>/tool/option-lint.mjs --canvas <slug> --direction <id>   one direction's option files: the same checks, and the
 *                                  comparisons with the other directions on the pages where both have a file; only the lines
 *                                  about this direction are said (a builder's explore-look.mjs runs this)
 *
 * An option is a file under design-canvas/project/explore/<slug>/<question>/ that exports `option` (label and note; pros and cons
 * too on a question whose map entry asks for notes) and
 * `states`, one render per state the question map names. It is read with TypeScript (the project's own, else one on this
 * machine: `projectTypescript`), and refused for:
 *   - a component used and imported from nowhere;
 *   - an import that would break the build: a project file that does not exist, lies outside the project or in the canvas's own
 *     folder outside explore/, or a package that is not installed;
 *   - a raw `button`, `input`, `select`, `textarea`, `dialog` or `table` (on React Native also `Pressable`, `TextInput`, ...: the
 *     adapter's `rawControls`), or an element given a control's role or press handler (`<div role="button" onClick>`), unless a
 *     `// design-canvas:bespoke <why>` comment says why that one is one of a kind: a marker excuses one control, the one on its
 *     own line or the next line of code (`excusedUses` in copies-guard.mjs), never the whole file and never a control drawn once
 *     per item of a list;
 *   - whatever bespoke lines it has, a look of its own: a `<style>` or stylesheet link, `StyleSheet.create` or a CSS-in-JS
 *     template, an inline style that positions or paints, a class the product's code never uses (in a product that defines
 *     classes or draws with Tailwind), a picture carried as data, a drawn `<svg>` bigger than an icon, a stylesheet or picture
 *     imported from the exploration folder;
 *   - in any stack, emoji drawn as interface, and an icon or picture drawn in the option itself (fixed SVG path data or polygon
 *     points, a path built in code from fixed points), unless the product's own code already draws the same; no bespoke line
 *     excuses either (`ownDrawingProblems`);
 *   - on a question whose options are built inside the real screen, anything that draws that screen again;
 *   - a state it renders that the map does not name, or a missing first state. Every state the map names is required only once
 *     the panel is refined to its one option (`options: 1`) or the map asks for all of them (`allStates: true`): a first round is
 *     the design, each option in its main state.
 * The words an option prints that the product's code and locale files never do are listed as new copy, not refused: new words
 * are a design decision the reviewer reads in the hand-over.
 *
 * That is the check of `.tsx` options. A project whose platform adapter (tool/platforms/index.mjs) writes options of another kind
 * (`adapter.option`) is checked by the adapter's `lintOption`, and needs no `typescript`; one whose adapter gives no check has its
 * options refused, since nothing could read their states and labels.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { resolveSpecifier, specifierBase } from "./closure.mjs";
import { bespokeMarks, excusedUses } from "./copies-guard.mjs";
import { loadAdapter, mapFile, mustBeInScreen, optionFiles, optionIdOf, optionRecordOf, readMap, TODAY_OPTION, writeOptionRegistry } from "./explore-map.mjs";
import { routeTable } from "./explore-pages.mjs";
import { directionKind } from "./direction-kind.mjs";
import { judgeOptions } from "./visual-world.mjs";
import { loadTypescript } from "./parity.mjs";
import { projectFrom } from "./project-root.mjs";
import { readSettingsSafe } from "./project-settings.mjs";

/** The raw tags a product part draws: an option uses the part. The markup checks of other stacks read the same table. */
export const RAW_TAGS = new Set(["button", "input", "select", "textarea", "dialog", "table"]);
/** Attributes whose string value is words a person reads. */
export const READ_ATTRIBUTES = new Set(["label", "title", "placeholder", "aria-label", "description", "alt", "heading", "text"]);

const rel = (root, at) => path.relative(root, at).split(path.sep).join("/");
export { optionFiles, writeOptionRegistry };

/** One file per question that its options may share: the page around them (the map's `inside`), checked like an option. */
export const SHARED_FILE = "inside.tsx";
const lowerFirst = (text) => text.replace(/^[A-Z](?![A-Z])/, (letter) => letter.toLowerCase());
/** The one sticky line an option's pros and cons are drawn as. */
export const stickyOf = ({ pros, cons }) => `${pros}, but ${lowerFirst(cons)}`;

/**
 * The TypeScript the check reads options with, or null when there is none: the project's own first, else one its canvas folder,
 * the skill or this machine has (`loadTypescript` in parity.mjs). Only the parser is used, which every recent version shares, so a
 * plain JavaScript project's options are read too.
 */
export function projectTypescript(root) {
  return loadTypescript(root);
}

/** What the option check says when no TypeScript is found anywhere `projectTypescript` looks. */
export const NO_TYPESCRIPT =
  "no TypeScript was found in the skill's own packages, the project or this machine, and the option check reads .tsx options with it: run the canvas install again, which installs the skill's packages, or install it once for this machine (npm i -g typescript)";

/**
 * Every word the product's code and locale files hold, lowercased and squeezed, to tell new copy from copy it has. `exts` adds the
 * stack's own source files (`stack.sourceExts`: `.vue`, `.html`, ...) to today's `.ts`, `.tsx`, `.js`, `.jsx` and `.json`. Under a
 * `public/` folder only `.json` is read: that is where an i18next app keeps its locale files, beside bundled scripts that are not
 * the product's words. `localeFiles` (absolute paths, settings.json's `locales`) are read wherever they live.
 */
export function productWords(root, exts = [], localeFiles = []) {
  const chunks = [];
  const visit = (dir, depth, jsonOnly) => {
    if (depth > 8) return;
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name.startsWith(".") || ["node_modules", "design-canvas", "dist", "build", "coverage"].includes(entry.name)) continue;
      const at = path.join(dir, entry.name);
      if (entry.isDirectory()) visit(at, depth + 1, jsonOnly || entry.name === "public");
      else if ((jsonOnly ? /\.json$/.test(entry.name) : /\.(tsx?|jsx?|json)$/.test(entry.name) || exts.some((ext) => entry.name.endsWith(ext))) && statSync(at).size < 2_000_000)
        chunks.push(readFileSync(at, "utf8"));
    }
  };
  visit(root, 0, false);
  for (const file of localeFiles) {
    try {
      if (statSync(file).size < 2_000_000) chunks.push(readFileSync(file, "utf8"));
    } catch {
      /* A named file that is missing is the preflight's to report. */
    }
  }
  return chunks.join("\n").toLowerCase().replace(/\s+/g, " ");
}

const squeeze = (text) => text.toLowerCase().replace(/\s+/g, " ").trim();

/* ------------------------------------------------------------------ the look an option may not bring of its own */

/* Files an option may never import from its exploration: a stylesheet or a picture of its own is a look drawn beside the product. */
const STYLESHEET_FILE = /\.(?:css|scss|sass|less|styl|stylus|pcss|postcss)$/i;
const PICTURE_FILE = /\.(?:png|jpe?g|gif|webp|avif|svg|ico|bmp|heic)$/i;
const ownLook = (name) => STYLESHEET_FILE.test(name) || PICTURE_FILE.test(name);

/**
 * Style properties that place a layer or paint it: an option that sets one inline draws its own look over the screen instead of
 * using the product's. Written as JSX and React Native write them (camelCase) and as CSS does (kebab-case); sizes, gaps and
 * flex are layout and stay allowed, as do custom properties (`--name`), which only hand a value to the product's CSS.
 */
const PAINTS_OR_PLACES = new Set(
  [
    "position", "inset", "insetBlock", "insetInline", "top", "right", "bottom", "left", "zIndex", "transform", "translate",
    "background", "backgroundColor", "backgroundImage", "color", "fill", "stroke", "opacity", "filter", "backdropFilter", "mixBlendMode",
    "border", "borderColor", "borderTop", "borderRight", "borderBottom", "borderLeft", "borderTopColor", "borderRightColor", "borderBottomColor",
    "borderLeftColor", "outline", "outlineColor", "boxShadow", "textShadow", "font", "fontFamily", "clipPath", "mask", "maskImage",
    "tintColor", "shadowColor", "shadowOpacity", "shadowRadius", "shadowOffset", "elevation", "overlayColor",
  ].flatMap((name) => [name, name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)]),
);
/** The properties of a style that place or paint, by name (`PAINTS_OR_PLACES`). */
export const placesOrPaints = (names) => names.filter((name) => PAINTS_OR_PLACES.has(String(name).trim()));
/** The property names of a CSS declaration list (`position: fixed; inset: 0`). */
export const cssPropertyNames = (text) =>
  String(text ?? "")
    .split(";")
    .map((one) => one.split(":")[0].trim())
    .filter((one) => one && !one.startsWith("--"));

/** A picture carried in the option itself: a data or blob address, which no product file serves. */
export const isDataPicture = (src) => /^\s*(?:data:|blob:)/i.test(String(src ?? ""));

/**
 * A drawn `<svg>`: bigger than an icon (a side over 64 by its width, height or viewBox), filling its box by its classes, or
 * holding words or a picture of its own. Icons stay allowed. `attrs` is `{ name: value }`, `children` the tags inside it.
 */
export function drawnSvg(attrs = {}, children = []) {
  const side = (value) => {
    const number = Number.parseFloat(String(value ?? ""));
    return Number.isFinite(number) ? number : 0;
  };
  const box = String(attrs.viewBox ?? attrs.viewbox ?? "").trim().split(/[\s,]+/).map(Number);
  const big = side(attrs.width) > 64 || side(attrs.height) > 64 || (box.length === 4 && box[2] > 64 && box[3] > 64 && !attrs.width && !attrs.height);
  const fills = /(?:^|\s)(?:w-full|h-full|size-full|w-screen|h-screen|inset-0|absolute|fixed)(?=\s|$)/.test(String(attrs.className ?? attrs.class ?? ""));
  const holds = children.some((tag) => ["text", "foreignObject", "foreignobject", "image"].includes(tag));
  return big || fills || holds;
}

/* ------------------------------------------------------------------ emoji and drawings of the option's own */

/* Emoji as an option would draw them: pictographs and flags, never the legal marks (copyright, registered, trademark). */
const EMOJI_CHAR = /(?![\u00a9\u00ae\u2122])[\p{Extended_Pictographic}\p{Regional_Indicator}]/gu;
/* SVG path data: a move, then numbers and path commands only. */
const PATH_DATA = /^\s*[Mm]\s*[-+]?(?:\d|\.\d)[\sMmLlHhVvCcSsQqTtAaZz\d.,+\-eE]*$/;
/* A path built in code with fixed points (SwiftUI, Compose, Flutter, canvas): a drawing written by hand. */
const FIXED_POINT_CALL = /\b(?:moveTo|lineTo|cubicTo|quadTo|quadraticBezierTo|conicTo|arcTo|addLine|addCurve|addQuadCurve|relativeMoveTo|relativeLineTo|move(?=\s*\(\s*to:))\s*\(\s*(?:to:\s*)?(?:CGPoint\s*\(\s*|Offset\s*\(\s*)?(?:x:\s*)?[-+]?\d/g;
const numbersIn = (text) => (String(text).match(/[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi) ?? []).length;
/* Path data as its commands and numbers, so the same drawing written with other spacing or commas reads the same. */
const flatPath = (text) => (String(text).match(/[MmLlHhVvCcSsQqTtAaZz]|[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi) ?? []).join(" ");
/* Every quoted string of a text, on one line. */
const quoted = (text) => [...String(text).matchAll(/(["'`])((?:(?!\1)[^\\\n]|\\.)*)\1/g)].map((hit) => hit[2]);

/** The text with its comments blanked, line breaks kept, so a line number still points at the same line. */
function codeOnly(text) {
  const blank = (hit) => hit.replace(/[^\n]/g, " ");
  return String(text)
    .replace(/\/\*[\s\S]*?\*\//g, blank)
    .replace(/<!--[\s\S]*?-->/g, blank)
    .replace(/(^|[\s;{}()])\/\/[^\n]*/g, (hit, before) => before + blank(hit.slice(before.length)));
}

/* The product's own source, read once a few seconds apart per project: what it already draws (its emoji, its path data). */
const drawingSources = new Map();
const DRAWING_EXTS = /\.(?:tsx|jsx|ts|js|mjs|cjs|vue|svelte|html|svg|xml|swift|kt|kts|dart|css|scss)$/;
function productDrawings(root) {
  const kept = drawingSources.get(root);
  if (kept && Date.now() - kept.at < 3000) return kept;
  const chunks = [];
  const visit = (dir, depth) => {
    if (depth > 10) return;
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name.startsWith(".") || VOCABULARY_SKIP.has(entry.name)) continue;
      const at = path.join(dir, entry.name);
      if (entry.isDirectory()) visit(at, depth + 1);
      else if (DRAWING_EXTS.test(entry.name) && statSync(at).size < 2_000_000) chunks.push(readFileSync(at, "utf8"));
    }
  };
  visit(root, 0);
  const text = chunks.join("\n");
  const paths = new Set(quoted(text).filter((one) => PATH_DATA.test(one) || /^[\d.,\s+-]+$/.test(one)).map(flatPath));
  const fresh = { at: Date.now(), emoji: new Set(text.match(EMOJI_CHAR) ?? []), paths };
  drawingSources.set(root, fresh);
  return fresh;
}

/**
 * Emoji drawn as interface, and icons or pictures the option draws itself (fixed SVG path data or polygon points, a path built in
 * code from fixed points), in an option file of any stack. What the product's own code already draws passes: the same emoji, the
 * same path data. A bespoke line excuses neither, since a drawing of the option's own is what it would excuse. Comments are not read.
 * Returns the problems as lines, `<file>:<line>: ...`.
 */
export function ownDrawingProblems({ root, file, text }) {
  const code = codeOnly(text);
  const lines = code.split("\n");
  const where = rel(root, file);
  const problems = [];
  let product = null;
  const own = () => (product ??= productDrawings(root));
  for (const [at, line] of lines.entries()) {
    const emoji = [...new Set(line.match(EMOJI_CHAR) ?? [])].filter((one) => !own().emoji.has(one));
    if (emoji.length)
      problems.push(`${where}:${at + 1}: draws emoji as interface (${emoji.join(" ")}): use the product's own icons or the icon library the option's plan names, never emoji`);
    const drawn = [];
    for (const one of quoted(line)) if (PATH_DATA.test(one) && numbersIn(one) >= 4) drawn.push(one);
    for (const hit of line.matchAll(/\bpoints\s*[=:]\s*\{?\s*(["'`])([\d.,\s+-]+)\1/g)) if (numbersIn(hit[2]) >= 6) drawn.push(hit[2]);
    if (drawn.some((one) => !own().paths.has(flatPath(one))))
      problems.push(`${where}:${at + 1}: draws its own icon or picture (fixed path data): take it from the product's own icons or the library the option's plan names, never a drawing made in the option`);
  }
  const calls = [...code.matchAll(FIXED_POINT_CALL)];
  if (calls.length >= 3) {
    const at = code.slice(0, calls[0].index).split("\n").length;
    problems.push(`${where}:${at}: draws its own shape from fixed points (${calls.length} path calls): take the icon or picture from the product or the library the option's plan names, never a drawing made in the option`);
  }
  return problems;
}

/** The lowercase elements that are no control but take a control's job when given its role or a press handler. */
const ROLE_JOBS = new Set(["button", "link", "checkbox", "switch", "radio", "tab", "menuitem", "option", "textbox", "searchbox", "combobox", "listbox", "slider", "spinbutton", "dialog", "alertdialog"]);
const PRESS = /^(?:on(?:Click|Press|PressIn|PressOut|LongPress|MouseDown|MouseUp|PointerDown|PointerUp|TouchStart|TouchEnd|KeyDown|KeyUp)|@click|v-on:click|\(click\)|on:click|onclick)$/;
/**
 * A hand-drawn control: a lowercase element that is no control of its own (`div`, `span`, `li`, ...) given a control's role or a
 * press handler. `name` is the element, `attrs` its attribute names and values (`{ role: "button", onClick: null }`). Returns
 * how it reads (`<div role="button">`, `<div onClick>`) or null.
 */
export function handDrawnControl(name, attrs = {}) {
  if (!/^[a-z]/.test(name) || RAW_TAGS.has(name) || ["a", "label", "summary", "option", "details", "form"].includes(name)) return null;
  const role = typeof attrs.role === "string" ? attrs.role.toLowerCase() : null;
  if (role && ROLE_JOBS.has(role)) return `<${name} role="${role}">`;
  const press = Object.keys(attrs).find((one) => PRESS.test(one));
  return press ? `<${name} ${press}>` : null;
}

/* The product's class vocabulary, read once a few seconds apart per project. */
const vocabularies = new Map();
const VOCABULARY_EXTS = /\.(?:tsx|jsx|ts|js|mjs|cjs|vue|svelte|html|css|scss|sass|less|styl|pcss)$/;
const VOCABULARY_SKIP = new Set(["node_modules", "design-canvas", "dist", "build", "out", "coverage", ".git", ".next", ".svelte-kit", ".nuxt", ".output", ".angular", ".canvas-build"]);

/**
 * Every class the product has: each class its stylesheets define (`.name`, in CSS files and in components' `<style>` blocks),
 * and each word its code writes in a string (where a class list is written: `className="card p-4"`, `cn("a", "b")`, a template's
 * `class="..."`). `tailwind` says the project draws with Tailwind, whose utilities exist without being written anywhere.
 */
export function productClasses(root) {
  const kept = vocabularies.get(root);
  if (kept && Date.now() - kept.at < 3000) return kept;
  const words = new Set();
  const defined = new Set();
  let tailwind = false;
  const visit = (dir, depth) => {
    if (depth > 10) return;
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name.startsWith(".") || VOCABULARY_SKIP.has(entry.name)) continue;
      const at = path.join(dir, entry.name);
      if (entry.isDirectory()) visit(at, depth + 1);
      else if (VOCABULARY_EXTS.test(entry.name) && statSync(at).size < 2_000_000) {
        const text = readFileSync(at, "utf8");
        if (/@tailwind\b|@import\s+["']tailwindcss|@plugin\s+["']/.test(text) || /^tailwind\.config\./.test(entry.name)) tailwind = true;
        /* A class a stylesheet defines: in a stylesheet, or a component's <style> block. */
        const sheets = /\.(?:css|scss|sass|less|styl|pcss)$/.test(entry.name) ? [text] : [...text.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)].map((hit) => hit[1]);
        for (const sheet of sheets)
          for (const hit of sheet.matchAll(/\.(-?[_a-zA-Z\\][\w\\:/[\]%.#-]*)/g)) {
            const name = hit[1].replace(/\\(.)/g, "$1").replace(/[.:].*$/, "");
            words.add(name);
            defined.add(name);
          }
        for (const hit of text.matchAll(/(["'`])((?:(?!\1)[^\\\n]|\\.)*)\1/g)) for (const word of hit[2].split(/[\s${}]+/)) if (word) words.add(word);
      }
    }
  };
  visit(root, 0);
  try {
    const pkg = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));
    if (pkg?.dependencies?.tailwindcss || pkg?.devDependencies?.tailwindcss || pkg?.dependencies?.nativewind || pkg?.devDependencies?.nativewind) tailwind = true;
  } catch {
    /* No package.json: no Tailwind named there. */
  }
  const fresh = { at: Date.now(), words, defined, tailwind };
  vocabularies.set(root, fresh);
  return fresh;
}

/* A Tailwind utility by its shape (variants taken off): one the framework draws without the product writing it. A bracketed value
   (`bg-[#123456]`) is a value of the option's own, never one of the product's tokens. */
const TAILWIND =
  /^-?(?:container|sr-only|not-sr-only|block|inline|inline-block|inline-flex|inline-grid|flex|grid|contents|hidden|table|static|fixed|absolute|relative|sticky|visible|invisible|truncate|italic|underline|uppercase|lowercase|capitalize|antialiased|grow|shrink|(?:flex|grid|basis|grow|shrink|order|col|row|auto-cols|auto-rows|gap|gap-x|gap-y|justify|justify-items|justify-self|items|content|self|place|p|px|py|pt|pr|pb|pl|ps|pe|m|mx|my|mt|mr|mb|ml|ms|me|space-x|space-y|w|min-w|max-w|h|min-h|max-h|size|inset|inset-x|inset-y|top|right|bottom|left|z|text|font|leading|tracking|line-clamp|whitespace|break|bg|from|via|to|rounded|rounded-[trblse]{1,2}|border|border-[xytrbl]|divide|divide-[xy]|outline|ring|ring-offset|shadow|opacity|fill|stroke|object|overflow|overflow-[xy]|aspect|columns|decoration|underline-offset|indent|align|list|placeholder|caret|accent|scroll|snap|touch|select|resize|cursor|pointer-events|will-change|transition|duration|ease|delay|animate|scale|scale-[xy]|rotate|translate-[xy]|skew-[xy]|origin|blur|brightness|contrast|drop-shadow|grayscale|hue-rotate|invert|saturate|sepia|backdrop-[a-z-]+|mix-blend|bg-blend|isolate|isolation|float|clear|box|appearance|table|sr|tabular-nums|ordinal|slashed-zero|lining-nums|oldstyle-nums|proportional-nums|diagonal-fractions|normal-case|no-underline|line-through|overline|not-italic|subpixel-antialiased)(?:-[\w./%]+)*)$/;
/** The variants in front of a utility (`md:`, `hover:`, `dark:`, `group-hover:`), and its `!` or `-`. */
const utilityOf = (word) => word.replace(/^(?:[\w-]+(?:\/[\w-]+)?:)+/, "").replace(/^!/, "");

/**
 * The classes of an option the product does not have: each word neither in the product's vocabulary (`productClasses`) nor, in a
 * project that draws with Tailwind, a utility of it written without a bracketed value of its own. In a product that defines no
 * class and has no Tailwind, only a bracketed value is one.
 */
export function unknownClasses(classes, vocabulary) {
  /* A product that defines no class anywhere and draws with no Tailwind has no classes to hold an option to: only a bracketed value
     of the option's own is refused there. */
  const judged = vocabulary.tailwind || (vocabulary.defined?.size ?? 1) > 0;
  return [...new Set(classes)].filter((word) => {
    if (!word || vocabulary.words.has(word)) return false;
    if (!judged) return word.includes("[");
    if (vocabulary.tailwind && !word.includes("[") && TAILWIND.test(utilityOf(word))) return false;
    return true;
  });
}

/**
 * Why one import would break the build, or null. Every option is imported by one registry (`generated/explore.tsx`) and slotted
 * options mount inside real screens, so one import that does not resolve breaks every option page and every slotted screen. A
 * project file must exist inside the project, and outside design-canvas/ unless it is an exploration file; a package must be
 * installed. A type-only package import is erased before the bundler sees it. `resolved` is the file the specifier lands on, as the
 * caller resolved it; `inProject` says the specifier names a project file however it is written (SvelteKit's `$lib/`). The markup
 * checks of other stacks (web-react.mjs `markupLint`) judge imports by this same rule.
 */
export function importProblem(spec, file, resolved, root, typeOnly, { inProject = false } = {}) {
  if (inProject || spec.startsWith(".") || specifierBase(spec, file, root) !== null) {
    /* A bundler query (`./icon.svg?react`) names the file before it. */
    const bare = spec.split("?")[0];
    const named = path.resolve(path.dirname(file), bare);
    const target = resolved ?? (spec.includes("?") ? resolveSpecifier(bare, file, root) : null) ?? (ownLook(bare) && spec.startsWith(".") && existsSync(named) ? named : null);
    if (!target) return `imports "${spec}", which does not resolve to a file, so the build would break`;
    const at = path.relative(root, target).split(path.sep).join("/");
    if (at.startsWith("../") || path.isAbsolute(at)) return `imports "${spec}", a file outside the project, so the build would break`;
    if (at.startsWith("design-canvas/") && !at.startsWith("design-canvas/project/explore/"))
      return `imports "${spec}" from the canvas's own files outside explore/: an option imports only the product's files and its exploration's files`;
    /* An exploration's own stylesheet or picture is a look drawn beside the product, never built in it. */
    if (at.startsWith("design-canvas/project/explore/") && STYLESHEET_FILE.test(bare))
      return `imports "${spec}", a stylesheet of the exploration's own: an option draws with the product's own styles, so build the look in the product's own code`;
    if (at.startsWith("design-canvas/project/explore/") && PICTURE_FILE.test(bare))
      return `imports "${spec}", a picture of the exploration's own: a picture standing in for the screen is a drawing, so build it with the product's own parts`;
    return null;
  }
  if (typeOnly || spec.startsWith("node:")) return null;
  try {
    createRequire(path.join(root, "package.json")).resolve(spec);
  } catch (error) {
    if (error?.code === "MODULE_NOT_FOUND") return `imports the package "${spec}", which is not installed in the project, so the build would break`;
  }
  return null;
}

/* JSX keeps HTML entities in its text and attribute strings; the copy list holds what the reviewer reads. One pass, so "&amp;#39;"
   stays "&#39;", and a code point out of range stays as written. */
const ENTITIES = { apos: "'", quot: '"', amp: "&", lt: "<", gt: ">", nbsp: " ", rsquo: "\u2019", lsquo: "\u2018", ldquo: "\u201c", rdquo: "\u201d", hellip: "\u2026", mdash: "\u2014", ndash: "\u2013", middot: "\u00b7", times: "\u00d7", copy: "\u00a9", reg: "\u00ae", trade: "\u2122" };
const decodeEntities = (text) =>
  String(text).replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, name) => {
    if (name[0] !== "#") return ENTITIES[name.toLowerCase()] ?? whole;
    const code = name[1].toLowerCase() === "x" ? Number.parseInt(name.slice(2), 16) : Number(name.slice(1));
    return Number.isInteger(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  });

/**
 * One option file's text, judged. Returns `{ problems, newCopy, states }`. `question` is the map's entry, `words` comes from
 * `productWords`, `ts` from `projectTypescript`.
 */
export function lintOption({ ts, root, file, text, question, words, shared = false, inScreen = false, rawControls = null }) {
  const problems = [];
  const newCopy = [];
  const where = rel(root, file);
  const say = (node, line) => {
    const at = node ? source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1 : 1;
    problems.push(`${where}:${at}: ${line}`);
  };
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  /* Emoji as interface, and icons or pictures drawn in the option itself. */
  problems.push(...ownDrawingProblems({ root, file, text }));
  /* Raw controls, judged once every one is found: a bespoke line excuses one of them, never the file. */
  const raws = [];

  /* Every imported name. */
  const imported = new Set();
  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) continue;
    const spec = statement.moduleSpecifier.text;
    const resolved = resolveSpecifier(spec, file, root);
    const broken = importProblem(spec, file, resolved, root, statement.importClause?.isTypeOnly);
    if (broken) say(statement, broken);
    const clause = statement.importClause;
    if (!clause) continue;
    const names = [];
    if (clause.name) names.push(clause.name.text);
    if (clause.namedBindings && ts.isNamedImports(clause.namedBindings)) for (const one of clause.namedBindings.elements) names.push(one.name.text);
    if (clause.namedBindings && ts.isNamespaceImport(clause.namedBindings)) names.push(clause.namedBindings.name.text);
    for (const name of names) imported.add(name);
  }

  /* Names bound in this file: a function, class or variable declared here, a parameter, or a name taken apart from a value
     (`({ Icon }) => <Icon />`, `{ icon: Glyph }`). A tag that uses one comes from the file itself, not from nowhere. */
  const defined = new Set();
  const visitDefs = (node) => {
    const bindsName =
      ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node) || ts.isVariableDeclaration(node) || ts.isParameter(node) || ts.isBindingElement(node);
    if (bindsName && node.name && ts.isIdentifier(node.name)) defined.add(node.name.text);
    ts.forEachChild(node, visitDefs);
  };
  visitDefs(source);

  const attrValue = (attr) => {
    const init = attr.initializer;
    if (!init) return true;
    if (ts.isStringLiteral(init)) return init.text;
    if (ts.isJsxExpression(init) && init.expression && (ts.isStringLiteral(init.expression) || ts.isNoSubstitutionTemplateLiteral(init.expression))) return init.expression.text;
    return null;
  };
  const tagName = (node) => (ts.isJsxElement(node) ? node.openingElement.tagName : node.tagName).getText(source);
  const attributesOf = (node) => (ts.isJsxElement(node) ? node.openingElement.attributes : node.attributes).properties;
  const isElement = (node) => ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node);

  /* The look an option may not bring of its own, whatever bespoke lines it has: build the look in the product's own code. */
  const vocabulary = productClasses(root);
  const OWN = "build the look in the product's own code";
  /* The platform's own controls by name beyond the web's tags (React Native's Pressable, TextInput, ...), when the adapter names them. */
  const nativeRaw = new Set(Object.values(rawControls ?? {}).flat().filter((name) => typeof name === "string" && /^[A-Z]/.test(name)));
  /* Every string an expression holds, as a class list or an address is written in it (`cn("a", ok && "b")`, a template's parts). */
  const stringsIn = (node) => {
    const out = [];
    const walk = (one) => {
      if (ts.isStringLiteral(one) || ts.isNoSubstitutionTemplateLiteral(one)) out.push(one.text);
      else if (ts.isTemplateExpression(one)) {
        out.push(one.head.text);
        for (const span of one.templateSpans) {
          walk(span.expression);
          out.push(span.literal.text);
        }
        return;
      }
      ts.forEachChild(one, walk);
    };
    if (node) walk(node);
    return out;
  };
  /* A control inside a list's callback (`items.map((one) => <button />)`) is drawn once per item. */
  const LISTS = new Set(["map", "flatMap", "forEach", "filter", "reduce", "from"]);
  const inList = (node) => {
    for (let up = node.parent; up; up = up.parent) {
      if (!(ts.isArrowFunction(up) || ts.isFunctionExpression(up))) continue;
      const call = up.parent;
      if (call && ts.isCallExpression(call) && call.arguments.includes(up) && ts.isPropertyAccessExpression(call.expression) && LISTS.has(call.expression.name.text)) return true;
    }
    return false;
  };
  const lineOf = (node) => source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;

  const visit = (node) => {
    if (isElement(node)) {
      const tag = tagName(node);
      const head = tag.split(".")[0];
      const attrs = {};
      const inits = {};
      for (const attr of attributesOf(node)) {
        if (!ts.isJsxAttribute(attr)) continue;
        const name = attr.name.getText(source);
        attrs[name] = attrValue(attr);
        inits[name] = attr.initializer ?? null;
      }
      if (/^[a-z]/.test(tag)) {
        const drawn = handDrawnControl(tag, attrs);
        if (RAW_TAGS.has(tag)) raws.push({ node, tag, line: lineOf(node), many: inList(node) });
        else if (drawn) raws.push({ node, tag, drawn, line: lineOf(node), many: inList(node) });
        if (tag === "style" || (tag === "link" && /stylesheet/i.test(String(attrs.rel ?? ""))))
          say(node, `a <${tag}> element of its own: an option draws with the product's own styles, so it brings none: ${OWN}`);
        if (tag === "svg") {
          const inner = [];
          const collect = (one) => {
            if (isElement(one) && one !== node) inner.push(tagName(one));
            ts.forEachChild(one, collect);
          };
          collect(node);
          if (drawnSvg(attrs, inner)) say(node, "a drawn <svg> picture standing in for UI: draw it with the product's own parts and icons");
        }
      } else {
        if (!defined.has(head) && !imported.has(head)) say(node, `<${tag}> is not imported from anywhere`);
        if (nativeRaw.has(tag)) raws.push({ node, tag, line: lineOf(node), many: inList(node) });
      }
      /* Inline styles that place a layer or paint it. */
      if (inits.style) {
        const expression = ts.isJsxExpression(inits.style) ? inits.style.expression : inits.style;
        const names = [];
        const read = (one) => {
          if (!one) return;
          if (ts.isObjectLiteralExpression(one)) for (const prop of one.properties) if (prop.name) names.push(prop.name.getText(source).replace(/^["']|["']$/g, ""));
          if (ts.isArrayLiteralExpression(one)) one.elements.forEach(read);
        };
        read(expression);
        if (expression && (ts.isStringLiteral(expression) || ts.isNoSubstitutionTemplateLiteral(expression))) names.push(...cssPropertyNames(expression.text));
        const painted = placesOrPaints(names);
        if (painted.length > 0) say(node, `a style that positions or paints (${painted.join(", ")}): colors and placement come from the product's own parts and classes: ${OWN}`);
      }
      /* Classes the product does not have. */
      for (const key of ["className", "class"]) {
        if (!inits[key]) continue;
        const classes = stringsIn(inits[key]).flatMap((one) => one.split(/\s+/)).filter(Boolean);
        for (const name of unknownClasses(classes, vocabulary)) say(node, `uses the class "${name}", which the product's code never uses: ${OWN}`);
      }
      /* A picture carried as data. */
      for (const key of ["src", "srcSet", "href", "source", "uri", "xlinkHref"])
        if (inits[key] && stringsIn(inits[key]).some(isDataPicture)) say(node, "a picture carried as data in the option: a picture standing in for the screen is a drawing, so build it with the product's own parts");
      for (const [name, value] of Object.entries(attrs)) {
        const out = typeof value === "string" ? decodeEntities(value) : value;
        if (READ_ATTRIBUTES.has(name) && typeof out === "string" && /\p{L}/u.test(out) && !words.includes(squeeze(out))) newCopy.push(out);
      }
    }
    /* Styles of its own made in code: React Native's StyleSheet, and CSS-in-JS. */
    if (ts.isCallExpression(node) && /^StyleSheet\.create$/.test(node.expression.getText(source)))
      say(node, `StyleSheet.create: styles of its own: an option draws with the product's own styles, so ${OWN}`);
    if (ts.isTaggedTemplateExpression(node) && /^(?:styled(?:\.\w+|\(.*\))?|css|keyframes|createGlobalStyle|injectGlobal)$/.test(node.tag.getText(source).replace(/\.attrs\(.*\)$/s, "")))
      say(node, `${node.tag.getText(source)}\`...\`: styles of its own: an option draws with the product's own styles, so ${OWN}`);
    if (ts.isJsxText(node)) {
      /* As the reviewer reads it: JSX text keeps its entities (&apos;, &amp;) in the source. */
      const line = decodeEntities(node.getText(source)).replace(/\s+/g, " ").trim();
      if (line && /\p{L}/u.test(line) && !words.includes(squeeze(line))) newCopy.push(line);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  const excused = excusedUses(text, raws);
  const marks = bespokeMarks(text);
  for (const one of raws) {
    if (excused.has(one)) continue;
    const what = one.drawn ? `a hand-drawn control (${one.drawn})` : `a raw <${one.tag}>`;
    if (one.many && marks.some((mark) => mark.reach.includes(one.line)))
      say(one.node, `${what} drawn by a list, once per item: a bespoke line keeps one control, never a list of them, so use the product's own part`);
    else say(one.node, `${what}: the product draws this job with its own part, so use that part (components.mjs find "${one.drawn ? "button" : one.tag}"), or say why this one is one of a kind (// design-canvas:bespoke <why>)`);
  }

  /* The exports: `option` with its words, and `states` with exactly the map's states. */
  const exported = new Map();
  for (const statement of source.statements) {
    if (!ts.isVariableStatement(statement)) continue;
    if (!statement.modifiers?.some((one) => one.kind === ts.SyntaxKind.ExportKeyword)) continue;
    for (const declaration of statement.declarationList.declarations) if (ts.isIdentifier(declaration.name)) exported.set(declaration.name.text, declaration.initializer);
  }
  /* Built inside the real screen (`mustBeInScreen`): the screen is drawn around every option, so nothing may draw it again. */
  if (inScreen) {
    if (shared)
      say(null, "draws a page around the options, but this question's options are built inside the real screen (the map's slot), which is already around them: delete this file");
    const placeholder = (node) => {
      const tag = ts.isJsxSelfClosingElement(node) ? node.tagName.getText(source) : ts.isJsxElement(node) ? node.openingElement.tagName.getText(source) : null;
      if (!tag || !/^(?:div|span|section|aside|main|header|nav|footer|figure)$/.test(tag)) return false;
      if (ts.isJsxElement(node) && node.children.some((child) => !(ts.isJsxText(child) && child.text.trim() === ""))) return false;
      const attributes = (ts.isJsxSelfClosingElement(node) ? node.attributes : node.openingElement.attributes).properties;
      const className = attributes.find((one) => ts.isJsxAttribute(one) && one.name.getText(source) === "className");
      const classes = className?.initializer && ts.isStringLiteral(className.initializer) ? className.initializer.text : "";
      const style = attributes.some((one) => ts.isJsxAttribute(one) && one.name.getText(source) === "style");
      /* A hairline or a dot (a side of 12px or less: h-px, w-0.5, size-2) is drawing, not a box standing in for the screen. */
      if (/(?:^|\s)(?:h|w|size)-(?:px|0\.5|1|1\.5|2|2\.5|3)(?=\s|$)/.test(classes)) return false;
      /* A layer over or behind real content in its own parent that spans the parent's full height (a tint, or a progress or band
         fill of any width: absolute with inset-0, inset-y-0 or h-full) takes no room in the layout and draws on that content, so it
         cannot stand in for a part of the screen. A box placed inside the parent, or a band of a fixed height (a grey band over a
         card standing for a photo), can, so it is judged. */
      const parent = node.parent && ts.isJsxElement(node.parent) ? node.parent : null;
      const fullHeight = /(?:^|\s)(?:inset-0|inset-y-0|h-full)(?=\s|$)/.test(classes);
      if (/(?:^|\s)absolute(?=\s|$)/.test(classes) && fullHeight && parent?.children.some((child) => child !== node && !(ts.isJsxText(child) && child.text.trim() === "")))
        return false;
      return (/\bbg-/.test(classes) && /\b(?:h|w|size|min-h|min-w|aspect)-/.test(classes)) || (style && !classes);
    };
    const visit = (node) => {
      if (placeholder(node))
        say(node, "an empty box standing for a part of the screen: the real screen is drawn around this option, so draw only what the option changes");
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  if (shared) return { problems, newCopy: [...new Set(newCopy)], states: [], fields: {} };
  const option = exported.get("option");
  const fields = {};
  if (!option || !ts.isObjectLiteralExpression(option)) say(null, "exports no `option` object ({ label, note })");
  else {
    for (const one of option.properties)
      if (ts.isPropertyAssignment(one) && (ts.isStringLiteral(one.initializer) || ts.isNoSubstitutionTemplateLiteral(one.initializer)))
        fields[one.name.getText(source).replace(/^["']|["']$/g, "")] = one.initializer.text;
    /* A note beside each option only on a question whose map entry asks for one (`notes: true`): by default the option speaks. */
    for (const key of question.notes ? ["label", "note", "pros", "cons"] : ["label", "note"])
      if (typeof fields[key] !== "string") say(option, `\`option\` has no "${key}" written as plain text`);
  }
  const statesNode = exported.get("states");
  const rendered = [];
  if (!statesNode || !ts.isObjectLiteralExpression(statesNode)) say(null, "exports no `states` object, one render per state the question map names");
  else for (const one of statesNode.properties) rendered.push(one.name?.getText(source).replace(/^["']|["']$/g, ""));
  const named = question.states.map((one) => one.id);
  const required = question.options === 1 || question.allStates === true ? named : named.slice(0, 1);
  for (const id of required)
    if (statesNode && !rendered.includes(id))
      say(statesNode, required.length === 1 ? `renders no "${id}", the main state every option is drawn in first` : `renders no "${id}", a state the question map names`);
  for (const id of rendered) if (!named.includes(id)) say(statesNode, `renders "${id}", which the question map does not name: add it to the map or take it out`);

  /* A whole page (`export const page = true`, or the address of the page it stands for): rendered under that page's address. */
  const pageNode = exported.get("page");
  let page = false;
  if (pageNode?.kind === ts.SyntaxKind.TrueKeyword) page = true;
  else if (pageNode && (ts.isStringLiteral(pageNode) || ts.isNoSubstitutionTemplateLiteral(pageNode))) {
    if (/^\/[^?#\s]*$/.test(pageNode.text)) page = pageNode.text;
    else say(pageNode, `\`page\` is "${pageNode.text}": an app address like "/tasks", with no query`);
  } else if (pageNode) say(pageNode, "`page` is `true` or the address of the page the option stands for, written as plain text");
  if (pageNode && inScreen)
    say(pageNode, "this question's options are built inside the real screen (the map's slot), never on a page of their own: take `page` out; a page of its own only when the reviewer asks for one (\"standalone\": true in the map)");

  return { problems, newCopy: [...new Set(newCopy)], states: rendered, fields, page };
}

/**
 * The option screen of a React Native app (Expo Router): `<app>/design-canvas/explore/[slug]/[question]/[option].tsx`, the stub
 * with its import of the registry made relative to where it sits. Written when it is missing or behind; returns its path, or null
 * when the app has no Expo Router folder.
 */
export function nativeOptionRoute({ root, skillDir, canvasDir }) {
  const app = existsSync(path.join(root, "src", "app")) && !existsSync(path.join(root, "app")) ? path.join("src", "app") : "app";
  if (!existsSync(path.join(root, app))) return null;
  const target = path.join(root, app, "design-canvas", "explore", "[slug]", "[question]", "[option].tsx");
  const spec = path.relative(path.dirname(target), path.join(canvasDir, "generated", "explore")).split(path.sep).join("/");
  const text = readFileSync(path.join(skillDir, "stubs", "expo-design-canvas-explore-option.tsx"), "utf8").replace(
    /from "(?:\.\.\/)+design-canvas\/generated\/explore"/,
    `from ${JSON.stringify(spec)}`,
  );
  if (!existsSync(target) || readFileSync(target, "utf8") !== text) {
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, text);
  }
  return path.relative(root, target).split(path.sep).join("/");
}

/**
 * The route a whole-page option renders at: `<page>/design-canvas/explore/<slug>/<question>/<option>`, a folder beside the page the
 * option stands for (`export const page`), so the app's own shell and the layouts of that page's folders wrap the option as they
 * wrap the page; a menu that marks its current item by address prefix marks the page's. The folder is named design-canvas, so the
 * overlay and the explorer treat it as the canvas's. Routes no option needs any more are taken out. `addresses` holds each option's
 * page address, or "" for a part of a page, which renders on the canvas's own route. Returns `{ problems }`.
 */
export function optionPages({ root, canvasDir, skillDir, addresses, newPages = [], keep = false }) {
  const problems = [];
  const record = path.join(canvasDir, "generated", "option-pages.json");
  let before = [];
  try {
    before = JSON.parse(readFileSync(record, "utf8"));
  } catch {
    /* None written yet. */
  }
  const stub = readFileSync(path.join(skillDir, "stubs", "app-design-canvas-explore-page.tsx"), "utf8");
  let table = routeTable(root);
  const wanted = [];
  const fresh = new Set(newPages.filter(Boolean).map((one) => one.split(/[?#]/)[0]));
  for (const address of [...new Set(addresses.filter((one) => one && one !== "/"))]) {
    let hit = table.find((one) => one.regex.test(address));
    /* A page the exploration designs from nothing has no route yet: a local page at its address, under the route that draws its
       parent address, so its options can stand at it before any of them is built. */
    if (!hit && fresh.has(address)) {
      const made = newPageRoute(root, table, address);
      if (made) {
        table = routeTable(root);
        hit = table.find((one) => one.regex.test(address));
      }
    }
    if (!hit || !/^(?:src\/)?app\//.test(hit.file.split(path.sep).join("/"))) {
      problems.push(`no App Router page draws ${address}, so a whole-page option cannot stand at it: \`page\` names the address of a page the app has`);
      continue;
    }
    const pageDir = path.dirname(hit.file);
    if (/\[\[?\.\.\./.test(pageDir)) {
      problems.push(`${address} is drawn by a catch-all route (${hit.file}), and Next allows no page under one: \`page\` names a page that is not a catch-all`);
      continue;
    }
    const target = path.join(pageDir, "design-canvas", "explore", "[slug]", "[question]", "[option]", "page.tsx");
    wanted.push(target.split(path.sep).join("/"));
    const spec = path.relative(path.join(root, path.dirname(target)), path.join(canvasDir, "generated", "explore")).split(path.sep).join("/");
    const text = stub.replace(/from "(?:\.\.\/)+design-canvas\/generated\/explore"/, `from ${JSON.stringify(spec)}`);
    const full = path.join(root, target);
    if (!existsSync(full) || readFileSync(full, "utf8") !== text) {
      mkdirSync(path.dirname(full), { recursive: true });
      writeFileSync(full, text);
    }
  }
  /* The canvas's own option route, written by the installer, is kept current too: a state switched in place needs its key. */
  for (const app of ["app", path.join("src", "app")]) {
    const base = path.join(root, app, "design-canvas", "explore", "[slug]", "[question]", "[option]", "page.tsx");
    if (!existsSync(base)) continue;
    const spec = path.relative(path.dirname(base), path.join(canvasDir, "generated", "explore")).split(path.sep).join("/");
    const text = stub.replace(/from "(?:\.\.\/)+design-canvas\/generated\/explore"/, `from ${JSON.stringify(spec)}`);
    if (readFileSync(base, "utf8") !== text) writeFileSync(base, text);
  }
  for (const old of keep ? [] : before.filter((one) => typeof one === "string" && !wanted.includes(one) && one.endsWith("/design-canvas/explore/[slug]/[question]/[option]/page.tsx"))) {
    const own = path.join(root, old.slice(0, -"/[slug]/[question]/[option]/page.tsx".length));
    rmSync(own, { recursive: true, force: true });
    try {
      if (readdirSync(path.dirname(own)).length === 0) rmSync(path.dirname(own), { recursive: true });
    } catch {
      /* Already gone. */
    }
  }
  mkdirSync(path.dirname(record), { recursive: true });
  const kept = keep ? before.filter((one) => typeof one === "string" && !wanted.includes(one)) : [];
  writeFileSync(record, `${JSON.stringify([...kept, ...wanted], null, 2)}\n`);
  return { problems };
}

/** The local page a new page stands at: `<the parent address's page folder>/<last segment>/page.tsx`, rendering nothing, every line
 *  local. Written only when the parent address is drawn by an App Router page that is not a catch-all. The file, or null. */
export function newPageRoute(root, table, address) {
  const parts = address.split("/").filter(Boolean);
  const last = parts.pop();
  if (!last || !/^[a-z0-9][a-z0-9._-]*$/i.test(last)) return null;
  const parent = `/${parts.join("/")}`;
  const above = table.find((one) => one.regex.test(parent));
  if (!above || !/^(?:src\/)?app\//.test(above.file.split(path.sep).join("/"))) return null;
  const dir = path.join(path.dirname(above.file), last);
  if (/\[\[?\.\.\./.test(dir)) return null;
  const file = path.join(root, dir, "page.tsx");
  if (existsSync(file)) return null;
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(
    file,
    "// design-canvas:local begin\n/* The address of a page an exploration designs from nothing, so its options stand inside the app's own layouts. */\nexport default function NewPage() {\n  return null;\n}\n// design-canvas:local end\n",
  );
  return path.relative(root, file);
}

/** The one file of a question its options may share (`SHARED_FILE` for `.tsx` options), in the option record's own kind. */
export const sharedFileOf = (option = TODAY_OPTION) => `inside${option.ext ?? ".tsx"}`;

/* What an adapter's `lintOption` returned, in the shape of the `.tsx` check's result: a bare list is the problems alone. */
const judged = (result) =>
  Array.isArray(result)
    ? { problems: result, newCopy: [], states: [], fields: {}, page: false }
    : {
        problems: result?.problems ?? [],
        newCopy: result?.newCopy ?? [],
        states: result?.states ?? [],
        fields: result?.fields ?? {},
        page: result?.page ?? false,
        /* What the platform read of the pages, for the sameness check of the canvas's options (`samenessOfCanvas`). */
        ...(result?.sameness ? { sameness: result.sameness } : {}),
        ...(result?.world ? { world: result.world } : {}),
      };
const isPromise = (value) => typeof value?.then === "function";

/**
 * The checker of a project's options, or `{ problem }` when none can read them: the adapter's `lintOption(file, ctx)` when it
 * gives one, else the `.tsx` check above, read with `projectTypescript` (only for `.tsx` options). The checker takes
 * `{ file, text, question, shared, inScreen }` and returns the `.tsx` check's `{ problems, newCopy, states, fields, page }`, or a
 * promise of it when the adapter's check is asynchronous (one that reads options in a browser). `ctx` holds `root`, `canvasDir`,
 * `slug`, `question`, `text`, `words`, `shared`, `inScreen` and `adapter`.
 */
export function optionChecker({ root, canvasDir, slug, adapter }) {
  const option = optionRecordOf(adapter);
  const own = typeof adapter?.lintOption === "function" ? adapter.lintOption : null;
  if (!own && (option.ext ?? ".tsx") !== ".tsx")
    return { problem: `no option check for ${option.ext} options: this project's platform adapter (${adapter?.id ?? adapter?.platform}) gives none, so nothing reads their states and labels` };
  const ts = own ? null : projectTypescript(root);
  if (!own && !ts) return { problem: NO_TYPESCRIPT };
  const words = productWords(root, adapter?.stack?.sourceExts ?? [], readSettingsSafe(canvasDir).settings?.locales ?? []);
  return {
    check: ({ file, text, question, shared = false, inScreen = false }) => {
      if (!own) return lintOption({ ts, root, file, text, question, words, shared, inScreen, rawControls: adapter?.rawControls ?? null });
      const result = own(file, { root, canvasDir, slug, question, text, words, shared, inScreen, adapter });
      /* Emoji and drawings of the option's own are refused in every stack's options, beside the adapter's own check. */
      const drawn = ownDrawingProblems({ root, file, text });
      const withDrawn = (one) => ({ ...one, problems: [...one.problems, ...drawn.filter((line) => !one.problems.includes(line))] });
      return isPromise(result) ? result.then((one) => withDrawn(judged(one))) : withDrawn(judged(result));
    },
  };
}

/**
 * Every option of a canvas's map judged: `{ problems, options: [{ question, file, id, ...lint }], waiting }`. A question with no
 * option file yet waits for a later round (`waiting`), so a whole feature's map is shown once and built a panel at a time.
 * `adapter` is the project's (`adapterFor`): its option files, ids and check; left out, today's `.tsx` options. With an adapter
 * whose check is asynchronous, the result is a promise of the same: a caller that passes an adapter awaits it.
 */
export function lintCanvas({ root, canvasDir, slug, map, adapter, direction = null }) {
  const option = optionRecordOf(adapter);
  const checker = optionChecker({ root, canvasDir, slug, adapter });
  if (checker.problem) return { problems: [checker.problem], options: [], waiting: [] };
  const waiting = [];
  const runs = [];
  for (const question of map.questions) {
    const files = optionFiles(canvasDir, slug, question.id, option);
    /* One direction: only the pages it has a file on, its siblings there read for the comparisons alone. */
    if (direction && !files.some((file) => optionIdOf(file, option) === direction)) continue;
    if (files.length === 0) {
      waiting.push(question.id);
      continue;
    }
    const shared = path.join(canvasDir, "project", "explore", slug, question.id, sharedFileOf(option));
    const inScreen = mustBeInScreen(question);
    if (existsSync(shared)) runs.push({ shared: true, mine: !direction, result: checker.check({ file: shared, text: readFileSync(shared, "utf8"), question, shared: true, inScreen }) });
    for (const file of files) runs.push({ question, file, mine: !direction || optionIdOf(file, option) === direction, result: checker.check({ file, text: readFileSync(file, "utf8"), question, inScreen }) });
  }
  const rel = (file) => path.relative(root, file).split(path.sep).join("/");
  const finish = (results) => {
    const problems = [];
    const options = [];
    const all = [];
    results.forEach((result, at) => {
      const run = runs[at];
      if (run.mine) problems.push(...result.problems);
      if (!run.shared) {
        const one = { question: run.question.id, file: run.file, id: optionIdOf(run.file, option), ...result };
        all.push(one);
        if (run.mine) options.push(one);
      }
    });
    if (options.length === 0)
      problems.push(direction ? `the direction ${direction} has no option file in the ${slug} map yet: run explore-map.mjs --canvas ${slug} --go, which writes them` : `no question of the ${slug} map has its option files yet: write them first`);
    const keep = direction ? (line) => aboutDirection(line, all, direction, rel) : () => true;
    /* The pages read: the structure, the visual world and the faults of each screen's options. */
    const finishRead = (same) => {
      problems.push(...same.problems.filter(keep));
      const n = Number(/^\d+/.exec(String(direction ?? ""))?.[0] ?? -1);
      const scores = direction ? same.scores.filter((one) => one.n === n || one.with === `option ${n}`) : same.scores;
      return { problems, options, waiting, sameness: scores };
    };
    const reads = all.some((one) => one.sameness);
    if (!reads) return { problems, options, waiting, sameness: [] };
    return samenessOfCanvas(map, all, { root, rel }).then(finishRead);
  };
  return runs.some((run) => isPromise(run.result)) ? Promise.all(runs.map((run) => run.result)).then(finish) : finish(runs.map((run) => run.result));
}

/**
 * Whether a comparison line is about one direction: a line that names another direction's file or label, and none of this
 * direction's, is another builder's to fix; a line that names no option at all (today's screen, the page) is everyone's.
 */
export function aboutDirection(line, options, id, rel = (file) => file) {
  const names = (one) => [rel(one.file), `(${one.fields?.label || one.id})`, one.id].filter(Boolean);
  const mine = options.filter((one) => one.id === id);
  const others = options.filter((one) => one.id !== id);
  if (mine.some((one) => names(one).some((name) => line.includes(name)))) return true;
  return !others.some((one) => names(one).some((name) => line.includes(name)));
}

/**
 * Each question's options against today's screen and against each other, in the question's first state, where the platform's
 * check read the pages: their structure, their visual world for the exploration's kind (direction-kind.mjs) and the faults
 * (visual-world.mjs `judgeOptions`). Returns `{ problems, scores }`, `scores` `[{ question, measure, n, label, with, ... }]`.
 */
export async function samenessOfCanvas(map, options, { root, rel = (file) => file } = {}) {
  const problems = [];
  const scores = [];
  const kind = root ? directionKind({ map, root }).kind : "new design";
  for (const question of map.questions ?? []) {
    const read = options.filter((one) => one.question === question.id && one.sameness);
    const state = question.states?.[0]?.id;
    if (read.length === 0 || !state) continue;
    const judged = await judgeOptions({
      screen: question.surface || question.id,
      kind,
      whole: Boolean(read[0].sameness.whole),
      today: { blocks: read[0].sameness.today ?? [], read: read[0].world?.today ?? null },
      options: read.map((one) => ({ n: Number(/^\d+/.exec(one.id)?.[0] ?? 0), label: one.fields?.label || one.id, file: one.file, blocks: one.sameness.states?.[state] ?? [], read: one.world?.states?.[state] ?? null })),
      rel,
    });
    problems.push(...judged.problems);
    scores.push(...judged.scores.map((one) => ({ question: question.id, ...one })));
  }
  return { problems, scores };
}

/** The question an option file belongs to, from its path, or null when it is no option file (of the option record's kind). */
export function questionOfFile(canvasDir, file, option = TODAY_OPTION) {
  const parts = path.relative(path.join(canvasDir, "project", "explore"), file).split(path.sep);
  const pattern = option.pattern ?? TODAY_OPTION.pattern;
  if (parts.length !== 3 || parts[0].startsWith("..") || !(pattern.test(parts[2]) || parts[2] === sharedFileOf(option))) return null;
  return { slug: parts[0], question: parts[1], shared: parts[2] === sharedFileOf(option) };
}

const isMain = (() => {
  try {
    return Boolean(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
})();

/* The command runs inside a function the module does not wait for: a top-level await here would keep this module evaluating
   while the adapters it loads import it back (a plain app's check reads `drawnSvg` from this file), and the two would wait on
   each other until Node gave up with an unsettled top-level await. */
async function main() {
  const argv = process.argv.slice(2);
  const argOf = (name) => {
    const at = argv.indexOf(`--${name}`);
    return at === -1 ? null : argv[at + 1];
  };
  const slug = argOf("canvas");
  const { root, canvasDir } = projectFrom();
  await (await import("../scripts/catch-up.mjs")).startOfRun({ who: "option-lint", root });
  if (!slug) {
    console.error("option-lint: --canvas <slug> names the canvas whose options are checked");
    process.exit(2);
  }
  const read = readMap(canvasDir, slug);
  if (read.error) {
    console.error(`option-lint: ${read.error}`);
    process.exit(1);
  }
  /* What the project's platform writes options as, and checks them with (tool/platforms/index.mjs); today's for a Next app. */
  const adapter = await loadAdapter(root);
  let result;
  const one = argOf("file");
  if (one) {
    const owner = questionOfFile(canvasDir, path.resolve(one), optionRecordOf(adapter));
    const question = owner && read.map.questions.find((each) => each.id === owner.question);
    if (!question) {
      console.error(`option-lint: ${one} is no option file of a question in ${path.relative(root, mapFile(canvasDir, slug))}`);
      process.exit(1);
    }
    const checker = optionChecker({ root, canvasDir, slug, adapter });
    if (checker.problem) {
      console.error(`option-lint: ${checker.problem.replace(/, which the option check reads options with$/, "")}`);
      process.exit(1);
    }
    const lint = await checker.check({ file: path.resolve(one), text: readFileSync(one, "utf8"), question, shared: owner.shared, inScreen: mustBeInScreen(question) });
    result = { problems: lint.problems, options: [{ question: question.id, id: optionIdOf(path.resolve(one), optionRecordOf(adapter)), ...lint }] };
  } else {
    const direction = argOf("direction");
    if (argv.includes("--direction") && !/^\d+-[a-z0-9-]+$/.test(String(direction ?? ""))) {
      console.error("option-lint: --direction <id> names a direction by its option file's name without the extension (1-ledger)");
      process.exit(2);
    }
    result = await lintCanvas({ root, canvasDir, slug, map: read.map, adapter, direction });
  }
  /* How much of each screen is drawn as today, and as each other option: the numbers behind the sameness lines. */
  for (const one of result.sameness ?? [])
    console.log(
      one.measure === "world"
        ? `${one.question}/option ${one.n} (${one.label}) against ${one.with}: ${one.same.length ? `shares ${one.same.join(", ")}` : "shares nothing of its visual world"}`
        : `${one.question}/option ${one.n} (${one.label}) against ${one.with}: ${Math.round(one.share * 100)}% drawn alike`,
    );
  for (const option of result.options) {
    if (option.newCopy.length) console.log(`${option.question}/${option.id}: new copy: ${option.newCopy.map((one) => `"${one}"`).join(", ")}`);
  }
  /* The command ends here on purpose: a browser that does not leave after its close must never hold the verdict back. */
  const end = async (code) => {
    await Promise.race([import("./platforms/web-plain.mjs").then((plain) => plain.closeLintBrowser?.()), new Promise((resolve) => setTimeout(resolve, 5000))]).catch(() => undefined);
    process.exit(code);
  };
  if (result.problems.length) {
    console.error(`option-lint: ${result.problems.length} problem(s):\n${result.problems.map((line) => `  - ${line}`).join("\n")}`);
    await end(1);
  }
  console.log(`option-lint: ${result.options.length} option(s) of ${slug}${argOf("direction") ? ` (${argOf("direction")})` : ""} pass`);
  await end(0);
}

if (isMain)
  main().catch((error) => {
    console.error(`option-lint: ${String(error?.stack ?? error)}`);
    process.exit(1);
  });
