#!/usr/bin/env node
/**
 * design-canvas — the design system: every component this project has, what it takes, where it is used, and whether the
 * design new work builds from uses it.
 *
 *   node <skill>/tool/components.mjs find "a menu of row actions"   what to use, best first, with a real usage example
 *   node <skill>/tool/components.mjs show components/ui/button.tsx  one component: exports, props, uses, frames
 *   node <skill>/tool/components.mjs state                          the state of the design system, in numbers
 *   node <skill>/tool/components.mjs audit                          the setup cleanup, for the Design System's Cleanup tab (cleanup.mjs)
 *   node <skill>/tool/components.mjs audit --keep <id>              keep one item as it is, never offered again
 *   node <skill>/tool/components.mjs --json                         the whole index
 *
 * An agent about to write UI has to answer one question: does this already exist? This is a registry the agent calls, and it
 * says what to use. Its second reader is a person who wants to understand the state of the design system. Every component file
 * is indexed, so the answer covers everything that exists.
 *
 * It reads files, once each, with no server, no browser and no build, so a project of a thousand component files is indexed in
 * about a second and this can run inside a PreToolUse hook.
 *
 * Per component file:
 *   exports     the component names it exports (`component-exports.mjs` decides what a component is; a constant, a schema or
 *               a context is logic and is never one)
 *   approved    whether a set of approved frames given to `buildIndex` (`registry`) reaches this file. No tool gives one
 *               now, so in a project it is always false and the lookup prints no approved or today's marks
 *   props       the variant props and their values, read from a `cva(` block: the shapes the component already has, which
 *               is what a new variant has to be added to rather than overridden at a call site
 *   doc         the first sentence of the file's own leading comment, which is where a codebase states when to use a part
 *   decisions   every comment in the file that carries a date (YYYY-MM-DD): the decisions about this part, written beside the
 *               code they govern, newest first. That is the whole knowledge store: no other file, no database, no mining
 *   importers   how many files import it, and a few of them
 *   example     one real call site, with its line: a golden example beats a description
 *   folder      its folder, which is how a project groups its system (`components/ui`, `components/common`)
 *
 * Cached in `design-canvas/rounds/components.json`, with the modification time of every file and folder
 * it was built from. Nothing is rebuilt while nothing has changed, and one new component file rebuilds it.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { readFileSync, readdirSync, realpathSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { cached, IMPORT_RE, mtimeOf, resolveSpecifier, timesHold } from "./closure.mjs";
import { loadSettings } from "./project-settings.mjs";
import { projectFrom, toolCommand, withoutProject } from "./project-root.mjs";
import { exportedComponents, hasJsx, isNeverDesign, isTsxSource, stripComments } from "./component-exports.mjs";
import { countRaw, languageOf, RAW_CONTROLS, rawTableFor } from "./lang/raw-controls.mjs";
import { adapterFor } from "./platforms/index.mjs";
import { PARTS_RULE as PLAIN_PARTS_RULE } from "./platforms/web-plain.mjs";
/** Bumped when the index's shape changes, so a cache written by an older tool is rebuilt and never trusted. */
export const INDEX_VERSION = 11;

/** Folders never walked: dependencies, build output, version control, the canvas itself, native tool caches. */
const SKIP_DIRS = new Set(["node_modules", ".git", ".next", ".next-canvas", "design-canvas", "__tests__", "dist", "build", "coverage", ".turbo", ".vercel", "Pods", ".expo", ".dart_tool", ".gradle"]);

/* What makes an `ios` or `android` folder a native shell (React Native, Flutter, Capacitor), at its top or one folder down. */
const SHELL_MARKERS = {
  ios: (name) => name === "Podfile" || /\.(xcodeproj|xcworkspace)$/.test(name),
  android: (name) => /^(build|settings)\.gradle(\.kts)?$/.test(name) || name === "gradlew",
};

/**
 * Is this `ios` or `android` folder a native shell around the app? Its files are generated or platform code, never the TSX
 * design system. A folder of that name without the markers (a web route `app/ios/`, a feature `components/android/`) is walked.
 */
function nativeShell(dir, name) {
  const marks = SHELL_MARKERS[name];
  if (!marks) return false;
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return false;
  }
  if (entries.some((one) => marks(one.name))) return true;
  return entries.some((one) => {
    if (!one.isDirectory() || one.name.startsWith(".") || SKIP_DIRS.has(one.name)) return false;
    try {
      return readdirSync(path.join(dir, one.name)).some(marks);
    } catch {
      return false;
    }
  });
}

/** How many importers and how many frames are listed per component (a count is kept for all of them). */
const LIST_CAP = 8;

/**
 * The area of the app a file belongs to: its feature folder under components/ (`components/tasks`), its first route segment under
 * app/ (route groups like `(shell)` skipped), else its first folder. A part used from two areas is shared; a part used only inside
 * its own feature is a feature piece, however many of that feature's files import it.
 */
export function areaOf(file) {
  const parts = String(file).replace(/^src\//, "").split("/");
  if (parts[0] === "components") return parts.length > 2 ? `components/${parts[1]}` : "components";
  if (parts[0] === "app") return `app/${parts.slice(1, -1).find((one) => !/^\(.*\)$/.test(one)) ?? ""}`;
  return parts.length > 1 ? parts[0] : ".";
}

/** The most a `find` prints, and the most `state` names per group: a wall of results is the problem, not the answer. */
const FIND_CAP = 6;
const GROUP_CAP = 5;

const rel = (root, at) => path.relative(root, at).split(path.sep).join("/");

/**
 * Every component file in the project, and every folder walked on the way.
 *
 * The folders are recorded because a new component file changes its folder's modification time and nothing else.
 */
export function walkComponentFiles(root) {
  const files = [];
  const folders = [];
  const visit = (dir) => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    folders.push(dir);
    for (const entry of entries.sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const at = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(entry.name) || entry.name.startsWith(".") || nativeShell(at, entry.name)) continue;
        visit(at);
        continue;
      }
      if (!entry.isFile()) continue;
      if (!isTsxSource(entry.name)) continue;
      const path_ = rel(root, at);
      if (isNeverDesign(path_)) continue;
      files.push(path_);
    }
  };
  visit(root);
  return { files, folders: folders.map((at) => rel(root, at)) };
}

/**
 * The keys of an object body that are the object's own, never a nested object's: a variant's value is often an object
 * (`open: { a: 1 }`), whose keys are not variant values.
 */
function topLevelKeys(body) {
  const keys = [];
  let depth = 0;
  for (let i = 0; i < body.length; i += 1) {
    const c = body[i];
    if (c === "{" || c === "[" || c === "(") depth += 1;
    else if (c === "}" || c === "]" || c === ")") depth -= 1;
    else if (depth === 0) {
      const key = /^([A-Za-z_$][\w$]*|"[^"]+"|'[^']+'|true|false)\s*:/.exec(body.slice(i));
      /* A key starts the body or follows a comma, so a word inside a value is never read as one. */
      if (key && (keys.length === 0 ? /^\s*$/.test(body.slice(0, i)) : /,\s*$/.test(body.slice(0, i)))) {
        keys.push(key[1].replace(/^["']|["']$/g, ""));
        i += key[0].length - 1;
      }
    }
  }
  return keys;
}

/**
 * The variant props a `cva(` block declares, as `{ prop: [values] }`.
 *
 * Why this and not the component's TypeScript props: a design system's real shapes live in its `cva` variants (a new
 * shape is usually a new value in the existing cva block, never a className override at the call site), and they are
 * the one part of a component's interface that is written as data rather than as types.
 * A props type would need a TypeScript program; this needs the file's text.
 */
export function variantProps(text) {
  const src = stripComments(text);
  const out = {};
  for (const call of src.matchAll(/\bcva\s*\(/g)) {
    const from = src.indexOf("variants", call.index);
    if (from === -1) continue;
    const open = src.indexOf("{", from);
    if (open === -1) continue;
    /* The `variants` object, by brace depth: its direct keys are the props, each holding an object of values. */
    let depth = 0;
    let end = -1;
    for (let i = open; i < src.length; i += 1) {
      if (src[i] === "{") depth += 1;
      else if (src[i] === "}") {
        depth -= 1;
        if (depth === 0) {
          end = i;
          break;
        }
      }
    }
    if (end === -1) continue;
    const body = src.slice(open + 1, end);
    let at = 0;
    while (at < body.length) {
      const key = /([A-Za-z_$][\w$]*|"[^"]+"|'[^']+')\s*:\s*\{/.exec(body.slice(at));
      if (!key) break;
      const keyStart = at + key.index;
      const valueOpen = keyStart + key[0].length - 1;
      let d = 0;
      let valueEnd = -1;
      for (let i = valueOpen; i < body.length; i += 1) {
        if (body[i] === "{") d += 1;
        else if (body[i] === "}") {
          d -= 1;
          if (d === 0) {
            valueEnd = i;
            break;
          }
        }
      }
      if (valueEnd === -1) break;
      const prop = key[1].replace(/^["']|["']$/g, "");
      out[prop] = topLevelKeys(body.slice(valueOpen + 1, valueEnd));
      if (out[prop].length === 0) delete out[prop];
      at = valueEnd + 1;
    }
  }
  /* A part written without cva says its shapes in its types: `variant?: "primary" | "secondary"`, directly or through an
     alias (`type ButtonVariant = "primary" | "secondary"`). A union of two or more string literals is read the same way. */
  const unions = new Map();
  for (const m of src.matchAll(/\btype\s+([A-Z]\w*)\s*=\s*((?:\|\s*)?"[^"\n]+"(?:\s*\|\s*"[^"\n]+")+)/g)) unions.set(m[1], m[2]);
  for (const m of src.matchAll(/\b([a-z]\w*)\??\s*:\s*([A-Z]\w*|(?:\|\s*)?"[^"\n]+"(?:\s*\|\s*"[^"\n]+")+)/g)) {
    const union = m[2].startsWith('"') || m[2].startsWith("|") ? m[2] : unions.get(m[2]);
    if (!union || out[m[1]]) continue;
    const values = [...union.matchAll(/"([^"]+)"/g)].map((one) => one[1]);
    if (values.length >= 2) out[m[1]] = values;
  }
  return out;
}

/**
 * The first sentence of what a file says about itself: its leading comment, or the comment written directly above its
 * first exported component.
 *
 * Many files describe a component under the imports, immediately above the export, so both places are read. A comment
 * between imports is about that import and is never read.
 */
export function leadingDoc(text) {
  const own = fileOwnDoc(text);
  if (own !== null) return own;
  /* The comment directly above the first exported component: the part's own description, written where it is declared. */
  const at = /\n(?:\/\*\*[\s\S]*?\*\/|(?:[ \t]*\/\/[^\n]*\n)+)\s*export\s+(?:default\s+)?(?:async\s+)?(?:function|const|let|var|class)\s/.exec(text);
  if (!at) return null;
  const comment = /\/\*\*([\s\S]*?)\*\//.exec(at[0]) ?? null;
  const body = comment ? comment[1] : at[0].split("\n").filter((line) => line.trim().startsWith("//")).map((line) => line.trim().replace(/^\/\/\s?/, "")).join(" ");
  return firstSentence(body);
}

/** The comment at the very top of a file, before any import, or null. */
function fileOwnDoc(text) {
  const head = text.slice(0, 4000);
  const block = /^\s*(?:"use client";?\s*|'use client';?\s*)?\/\*\*?([\s\S]*?)\*\//.exec(head);
  let body = null;
  if (block) body = block[1];
  else {
    const lines = [];
    for (const line of head.split("\n")) {
      const bare = line.trim();
      if (bare === "" || /^["']use client["'];?$/.test(bare)) {
        if (lines.length > 0) break;
        continue;
      }
      if (!bare.startsWith("//")) break;
      lines.push(bare.replace(/^\/\/\s?/, ""));
    }
    if (lines.length > 0) body = lines.join(" ");
  }
  return firstSentence(body);
}

/** One sentence, cleaned of a comment's own decoration, or null when there is nothing to say. */
function firstSentence(body) {
  if (body === null || body === undefined) return null;
  const words = body
    .split("\n")
    .map((line) => line.replace(/^\s*\*\s?/, "").trim())
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
  if (words === "") return null;
  const stop = /[.!?](\s|$)/.exec(words);
  const first = stop ? words.slice(0, stop.index + 1) : words;
  return first.length > 240 ? `${first.slice(0, 237)}...` : first;
}

/**
 * What was decided about a part: every comment in its file that carries a date.
 *
 * The decisions about a component live in the component's own file, as short dated comments that state the decision in
 * neutral words: `// 2025-01-15: one primary button per footer`. A label after the date (`// 2025-01-15, design review: ...`)
 * is read the same way. A comment beside the code it governs moves and changes with that code, and needs nothing installed to
 * read or write: a comment with a date in it is a decision, and the lookup prints it.
 *
 * The scanner skips strings, so a URL or a date inside code is never read as one.
 */
export function commentBlocks(text) {
  const blocks = [];
  let last = null;
  let line = 1;
  const n = text.length;
  for (let i = 0; i < n; ) {
    const c = text[i];
    const d = text[i + 1];
    if (c === "\n") {
      line += 1;
      i += 1;
      continue;
    }
    if (c === '"' || c === "'" || c === "`") {
      /* A plain string ends at its line, so an apostrophe in JSX text never hides more than that line. */
      i += 1;
      while (i < n && text[i] !== c) {
        if (text[i] === "\\") i += 1;
        else if (text[i] === "\n") {
          if (c !== "`") break;
          line += 1;
        }
        i += 1;
      }
      if (text[i] === c) i += 1;
      continue;
    }
    if (c === "/" && d === "/") {
      const stop = text.indexOf("\n", i) === -1 ? n : text.indexOf("\n", i);
      const ownLine = /^[ \t]*$/.test(text.slice(text.lastIndexOf("\n", i - 1) + 1, i));
      const body = text.slice(i + 2, stop).trim();
      /* Consecutive `//` lines are one comment. */
      if (last && ownLine && last.ownLine && last.endLine === line - 1) {
        last.text += `\n${body}`;
        last.endLine = line;
      } else {
        last = { line, endLine: line, text: body, ownLine };
        blocks.push(last);
      }
      i = stop;
      continue;
    }
    if (c === "/" && d === "*") {
      const close = text.indexOf("*/", i + 2);
      const stop = close === -1 ? n : close;
      const raw = text.slice(i + 2, stop);
      const body = raw
        .split("\n")
        .map((one) => one.replace(/^\s*\*+\s?/, "").trim())
        .join("\n")
        .trim();
      blocks.push({ line, endLine: line + (raw.match(/\n/g) ?? []).length, text: body });
      line += (raw.match(/\n/g) ?? []).length;
      last = null;
      i = stop + 2;
      continue;
    }
    i += 1;
  }
  return blocks;
}

const DATE_RE = /\b20\d\d-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])\b/g;
const DECISION_CAP = 360;

/** A long comment cut to what an agent needs: its headline, then the sentence the date sits in. */
function clipDecision(flat) {
  if (flat.length <= DECISION_CAP) return flat;
  const dateAt = flat.search(DATE_RE);
  const sentenceAt = Math.max(0, flat.lastIndexOf(". ", dateAt) + 2);
  if (sentenceAt < 160) return `${flat.slice(0, DECISION_CAP - 3)}...`;
  const head = /^.{1,160}?[.!?](\s|$)/.exec(flat)?.[0].trim() ?? `${flat.slice(0, 120)}...`;
  const room = DECISION_CAP - head.length - 7;
  return `${head} [...] ${flat.slice(sentenceAt, sentenceAt + room)}${flat.length > sentenceAt + room ? "..." : ""}`;
}

/** The decisions in one file's text, newest first: `{ at, line, text }`. */
export function decisionsIn(text) {
  const out = [];
  for (const block of commentBlocks(text)) {
    const flat = block.text.replace(/\s+/g, " ").trim();
    const dates = flat.match(DATE_RE);
    if (!dates) continue;
    out.push({ at: [...dates].sort().at(-1), line: block.line, text: clipDecision(flat) });
  }
  return out.sort((a, b) => b.at.localeCompare(a.at) || a.line - b.line);
}

/**
 * What agents wrote in real work about whether a part fits, and the copies guard's refusals, kept in `rounds/checks-log.jsonl`.
 * Read, never required: most projects have no log.
 */
export function readKnowledge(canvasDir) {
  const reasons = new Map();
  const refusals = new Map();
  try {
    for (const line of readFileSync(path.join(canvasDir, "rounds", "checks-log.jsonl"), "utf8").split("\n")) {
      if (line.trim() === "") continue;
      let entry;
      try {
        entry = JSON.parse(line);
      } catch {
        continue;
      }
      const name = entry.name;
      if (typeof name !== "string" || name === "") continue;
      if (entry.outcome === "refused") refusals.set(name, (refusals.get(name) ?? 0) + 1);
      if (typeof entry.reason === "string" && entry.reason.trim() !== "") {
        if (!reasons.has(name)) reasons.set(name, []);
        const list = reasons.get(name);
        const said = entry.reason.trim();
        if (!list.some((one) => one.reason === said)) list.push({ reason: said, file: entry.file ?? null, at: entry.at ?? null });
      }
    }
  } catch {
    /* No log yet. */
  }
  const files = [path.join(path.basename(canvasDir), "rounds", "checks-log.jsonl").split(path.sep).join("/")];
  return { reasons, refusals, files };
}

/**
 * The design system's sets, by the file each one draws, as the last `system-capture.mjs` wrote them: the parts on the
 * Design System tab. Empty until a set is photographed.
 */
export function readSystem(canvasDir) {
  const out = {};
  try {
    const manifest = JSON.parse(readFileSync(path.join(canvasDir, "shots", "_system", "manifest.json"), "utf8"));
    for (const set of manifest.sets ?? []) {
      /* The grid's own words ("Warning", "Icon only") are a designer's words for the variants, so `find` matches on them. */
      const labels = (set.blocks ?? []).flatMap((block) => [block.title, ...block.rows.map((one) => one.label), ...block.columns.map((one) => one.label)]);
      (out[set.source] ??= []).push({ id: set.id, name: set.name, group: set.group, labels, alike: set.alike ?? null });
    }
  } catch {
    /* Nothing photographed yet. */
  }
  return out;
}

/**
 * Look-alikes: parts that do one job. A component's job is the last word of its name (`IconButton`, `GhostButton` and
 * `Button` are all buttons; `DialogContent` is a piece of a dialog, not another dialog), and the raw HTML element is the
 * same job done with no part at all. Fifty buttons where one would do is the failure this exists to make visible.
 */
const KINDS = {
  button: { words: ["button", "btn"], tag: "button" },
  menu: { words: ["menu", "dropdown"] },
  dialog: { words: ["dialog", "modal"], tag: "dialog" },
  sheet: { words: ["sheet", "drawer"] },
  "pill or badge": { words: ["pill", "badge", "chip", "tag"] },
  "text field": { words: ["input", "field", "textarea"], tag: "input" },
  select: { words: ["select", "picker", "combobox"], tag: "select" },
  tabs: { words: ["tabs", "tab"] },
  card: { words: ["card"] },
  toggle: { words: ["toggle", "switch", "checkbox"] },
  tooltip: { words: ["tooltip", "popover"] },
  table: { words: ["table"], tag: "table" },
};
/** The job each raw web element does: a `<textarea>` is a text field. The web table of `lang/raw-controls.mjs`. */
export const RAW_TAG_JOB = { ...RAW_CONTROLS.web };

/**
 * The raw controls the index counted, `{ name: job }`: the web tags unless the index records another table (`rawJobs`, written
 * only for a platform whose table is not the web's, so a web project's index keeps its shape).
 */
const rawJobsOf = (index) => index.rawJobs ?? RAW_CONTROLS.web;

/**
 * Each job's shared part on the Design System: the part the look-alikes name for the job (`lookalikes`), found among the Design
 * System's sets (`system`, its manifest) by file and name. Returns { [job]: { set, file, under } }, `under` the files that part
 * is built on. The audit matches hand-drawn copies to it, and the edit guard names it (copies-guard.mjs).
 *
 * A project part the tab has no card for (not shared widely enough to be drawn there) is still the job's shared part: it
 * stands in as a set with no pictures, under the name a card would carry, so the audit and the guard keep the job.
 *
 * A plain app's part is a class (its stylesheet's entry lists each job's classes, `jobs`): the job's entry also carries `classes`,
 * the part's classes for that job, and `contexts`, the controls the product styles by where they sit (`{ button: ["hud"] }`), which
 * the edit guard reads (copies-guard.mjs). A project whose index has no `jobs` gets neither, so its entries keep their shape.
 */
export function sharedParts(index, system) {
  const byFile = {};
  for (const set of system?.sets ?? []) (byFile[set.source] ??= []).push(set);
  const squash = (text) => String(text).toLowerCase().replace(/[^a-z0-9]/g, "");
  /* The controls a stylesheet styles by where they sit (`.hud button`), from every entry that records them. */
  const contexts = {};
  for (const entry of Object.values(index.components ?? {}))
    for (const [tag, classes] of Object.entries(entry.contexts ?? {})) contexts[tag] = [...new Set([...(contexts[tag] ?? []), ...classes])].sort();
  const out = {};
  for (const one of lookalikes(index, byFile)) {
    const first = one.shared[0];
    if (!first) continue;
    const set =
      (byFile[first.file] ?? []).find((candidate) => squash(candidate.name) === squash(first.name)) ??
      (index.components[first.file] ? { id: null, name: first.name.replace(/([a-z0-9])([A-Z])/g, "$1 $2"), source: first.file, blocks: [] } : null);
    if (!set) continue;
    /* A plain app's part is its classes: an entry that lists each job's classes (`jobs`) hands them to the edit guard. */
    const classes = index.components[first.file]?.jobs?.[one.kind];
    out[one.kind] = {
      set,
      file: first.file,
      under: one.under ?? [],
      ...(Array.isArray(classes) && classes.length > 0 ? { classes: [...classes] } : {}),
      ...(Array.isArray(classes) && Object.keys(contexts).length > 0 ? { contexts } : {}),
    };
  }
  return out;
}

/** The surfaces that open over a page, by the same name table: what a coverage check looks for behind a screen. */
const SURFACES = ["dialog", "sheet", "menu"];

/** "dialog", "sheet" or "menu" when a component's name says it is one (its last word, as `KINDS` reads names), else null. */
export function surfaceKind(name) {
  const last = nameWords(name).at(-1);
  return SURFACES.find((kind) => KINDS[kind].words.includes(last)) ?? null;
}

/** The job a component's name says it does (`IconButton` is a button, `UserSelect` a select), as `KINDS` reads names, or null. */
export function jobOf(name) {
  const last = nameWords(name).at(-1);
  return Object.entries(KINDS).find(([, { words: heads }]) => heads.includes(last) || heads.some((head) => name.toLowerCase().endsWith(head)))?.[0] ?? null;
}

/**
 * The text that defines `name` in a file: from its `function` or `const` to the next top-level statement, comments removed and
 * quotes emptied, so a brace, a tag or a word inside a string or class list never counts. Null when the file does not define it.
 */
export function definitionOf(text, name) {
  if (!text || !/^[A-Za-z_$][\w$]*$/.test(name)) return null;
  const src = stripComments(text)
    .replace(/`(?:[^`\\]|\\.)*`/g, "``")
    .replace(/"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'/g, '""');
  const def = new RegExp(`\\bfunction\\s+${name}\\b|\\b(?:const|let)\\s+${name}\\b`).exec(src);
  if (!def) return null;
  const rest = src.slice(def.index);
  const end = rest.slice(1).search(/\n(?:export\s|function\s|const\s|let\s|class\s|type\s|interface\s)/);
  return end >= 0 ? rest.slice(0, end + 1) : rest;
}

/**
 * What a part draws at its root: the element its own function returns (`div`, `button`, `Dialog`, `AvatarPrimitive.Root`), read
 * from the outermost `return` (or arrow body) of the definition named `name`; a fragment counts as its first child. Early
 * `return null`s are passed over, and returns nested deeper (a `.map`, a helper inside) are not the root. Null when unread.
 */
export function rootElement(text, name) {
  const body = definitionOf(text, name);
  if (!body) return null;
  const found = [];
  let depth = 0;
  for (const m of body.matchAll(/[{}]|\breturn\s*\(?\s*(?:(null)\b|<\s*(>)?\s*([A-Za-z][\w.]*)?)|=>\s*\(?\s*<\s*(>)?\s*([A-Za-z][\w.]*)?/g)) {
    if (m[0] === "{") depth += 1;
    else if (m[0] === "}") depth -= 1;
    else if (m[1]) found.push({ depth, tag: null });
    else {
      let tag = m[3] ?? m[5] ?? null;
      if (m[2] || m[4] || /^(?:React\.)?Fragment$/.test(tag ?? "")) tag = body.slice(m.index + m[0].length).match(/^[^<]*<\s*([A-Za-z][\w.]*)/)?.[1] ?? null;
      found.push({ depth, tag });
    }
  }
  if (found.length === 0) return null;
  const outer = Math.min(...found.map((one) => one.depth));
  return found.filter((one) => one.depth === outer && one.tag).at(-1)?.tag ?? null;
}

/**
 * A page-sized part is not a building block: a route file (a page, a layout), or a view that only route files draw, is the page
 * itself, so it never gets a card on the Design System. `isRoute(file)` is `isRouteFile` in reminders.mjs.
 */
export function pageSized(index, file, isRoute) {
  if (isRoute(file)) return true;
  const users = index.components[file]?.importedBy ?? [];
  const importers = index.components[file]?.importers ?? 0;
  return importers > 0 && importers === users.length && users.every((one) => isRoute(one));
}

/**
 * The hard-coded copies of each shared part: the raw elements (`<button>`, `<input>`, `<textarea>`, `<select>`, `<dialog>`,
 * `<table>`) drawn outside the part that does that job. The shared part of a job is the one named for it (`Button`, `Input`),
 * the most used when several are; its own file and the primitives it is built on are not copies. Nothing is hidden because it
 * is not a component: fifty pages each drawing their own button are fifty copies on Button's card.
 * Returns { [shared part's file]: { job, part, count, files: [{ file, count }] } }, the files most copies first.
 */
export function hardCodedCopies(index) {
  const out = {};
  const jobs = rawJobsOf(index);
  for (const [job, { words: heads }] of Object.entries(KINDS)) {
    const tags = Object.keys(jobs).filter((name) => jobs[name] === job);
    if (tags.length === 0) continue;
    const named = Object.entries(index.components)
      .filter(([, entry]) => entry.exports.some((name) => heads.includes(name.toLowerCase())))
      .sort((a, b) => (b[1].importers ?? 0) - (a[1].importers ?? 0));
    if (named.length === 0) continue;
    const [file, entry] = named[0];
    const under = new Set([file, ...(entry.imports ?? [])]);
    const files = Object.entries(index.raw ?? {})
      .filter(([one]) => !under.has(one))
      .map(([one, sites]) => ({ file: one, count: tags.reduce((sum, name) => sum + (sites[name] ?? 0), 0) }))
      .filter((one) => one.count > 0)
      .sort((a, b) => b.count - a.count || a.file.localeCompare(b.file));
    const count = files.reduce((sum, one) => sum + one.count, 0);
    if (count > 0) out[file] = { job, part: entry.exports.find((name) => heads.includes(name.toLowerCase())), count, files };
  }
  return out;
}

/** How often each raw element is drawn in one TSX file's text: the web tags, or the given `{ name: job }` table's controls. */
export function rawSites(text, table = RAW_CONTROLS.web) {
  return countRaw(text, table, "jsx");
}

/** A value re-export (`export { X } from "./X"`, `export * from "./X"`), the shape a folder's index.ts is made of; type re-exports draw nothing. */
const REEXPORT_RE = /export\s+(\*(?:\s+as\s+\w+)?|\{[^}]*\})\s*from\s*["']([^"']+)["']/g;
/** How many barrels deep an import is followed: an index.ts re-exporting another index.ts is as far as projects go. */
const BARREL_DEPTH = 3;

/**
 * The direct project-relative imports of one file's text, resolved to repo-relative paths. An import that lands on a plain
 * module (a folder's index.ts) counts as an import of the component files that module re-exports: the index only reads
 * component files, so a part reached through its folder's index still counts as imported.
 */
function importsOf(text, file, root, moduleText = () => null) {
  const out = new Set();
  /* `names`: the names taken from the module (null: all of it, as `import * as` or a dynamic import does). A barrel's
     re-export is followed only for the names asked of it, so importing a folder's dialog is not a use of its button. */
  const follow = (at, names, depth) => {
    out.add(rel(root, at));
    if (depth >= BARREL_DEPTH || /\.(tsx|jsx)$/.test(at)) return;
    for (const match of (moduleText(at) ?? "").matchAll(REEXPORT_RE)) {
      let asked = names;
      if (match[1].startsWith("{")) {
        const pairs = namesIn(match[1]);
        const wanted = pairs.filter(({ as }) => !names || names.has(as)).map(({ name }) => name);
        if (wanted.length === 0) continue;
        asked = new Set(wanted);
      }
      const next = resolveSpecifier(match[2], at, root);
      if (next) follow(next, asked, depth + 1);
    }
  };
  for (const match of text.matchAll(IMPORT_RE)) {
    const spec = match[1] ?? match[2];
    if (!spec) continue;
    const at = resolveSpecifier(spec, file, root);
    if (at) follow(at, match[1] ? importedNames(match[0]) : null, 0);
  }
  return [...out];
}

/** `{ A, B as C, type D }` as [{ name: "A", as: "A" }, { name: "B", as: "C" }]: type-only names draw nothing. */
function namesIn(braces) {
  return braces
    .replace(/[{}]/g, "")
    .split(",")
    .map((one) => one.trim())
    .filter((one) => one && !one.startsWith("type "))
    .map((one) => {
      const [name, as] = one.split(/\s+as\s+/);
      return { name: name.trim(), as: (as ?? name).trim() };
    });
}

/** The names an `import ... from` or `export ... from` statement takes, or null when it takes the whole module (`* as`, `export *`). */
function importedNames(statement) {
  if (/^(?:import|export)\s+(?:type\s+)?\*/.test(statement) || /\*\s+as\s+\w+/.test(statement)) return null;
  const names = new Set(namesIn(statement.match(/\{[^}]*\}/)?.[0] ?? "").map(({ name }) => name));
  /* A default import takes the module's default. */
  if (/^import\s+(?!type\s)\w+\s*(?:,|from)/.test(statement)) names.add("default");
  return names;
}

/**
 * The line a file first draws `<Name` on, as `{ line, text }`, or null.
 *
 * The end of the line counts as a boundary: a component with its props on the following lines is written `<MenuRow` and
 * nothing else on that line.
 */
function drawnAt(text, name) {
  const lines = text.split("\n");
  const tag = new RegExp(`<${name}(?=[\\s/>]|$)`);
  for (let i = 0; i < lines.length; i += 1) {
    if (!tag.test(lines[i])) continue;
    /* The whole opening tag, not the line it starts on: `<MenuRow` alone is nothing anybody can copy. Take lines
       until the tag closes, and no more than a handful, because the point is the shape and its props. */
    const taken = [];
    for (let j = i; j < lines.length && taken.length < 8; j += 1) {
      const closes = /\/?>\s*$/.test(lines[j]);
      /* The source's own commentary is not part of the shape to copy. */
      const bare = lines[j].trim();
      if (!bare.startsWith("//") && !bare.startsWith("/*") && !bare.startsWith("*")) taken.push(lines[j]);
      if (closes) break;
    }
    if (taken.length === 0) continue;
    /* Printed as written, minus the indentation the first line carries, so it reads as a snippet and not as a column. */
    const indent = /^\s*/.exec(taken[0])[0].length;
    const snippet = taken.map((line) => line.slice(Math.min(indent, /^\s*/.exec(line)[0].length))).join("\n");
    return { line: i + 1, text: snippet.length > 600 ? `${snippet.slice(0, 597)}...` : snippet };
  }
  return null;
}

/**
 * Build the index: every component file, with what the header above lists.
 *
 * `registry` is a set of approved frames (`{ buildFrom, components: { <file>: { frames } } }`) or null, as no tool gives one
 * now. It decides one field, `approved`, and which usage example is shown first, and nothing else.
 *
 * `adapter` is the project's platform adapter (`platforms/index.mjs` `adapterFor`), or null for today's web reading. It picks
 * the raw-control table (`lang/raw-controls.mjs`), and its `sourceIndex(root, ctx)` adds the parts of the languages the TSX walk
 * does not read (Swift, Kotlin, Dart, Vue, ...): `{ components: { <file>: entry }, raw?: { <file>: { name: count } },
 * files?: [every file it read], folders?: [every folder it walked] }`. An entry gives what its reader knows (`exports` at
 * least); the rest is filled in here. A TSX file stays the walk's. `source` is that result already awaited: an asynchronous
 * reader runs through `loadIndex`.
 */
export function buildIndex({ root, registry, knowledge = { reasons: new Map(), refusals: new Map() }, adapter = null, source }) {
  const { files, folders } = walkComponentFiles(root);
  const tables = rawTablesOf(adapter);
  /* TSX is read with the web tags wherever the platform's table has no JSX of its own (a web view inside a native app). */
  const jsxTable = tables.jsx ?? RAW_CONTROLS.web;
  if (source === undefined && typeof adapter?.sourceIndex === "function") {
    source = adapter.sourceIndex(root, sourceContext(adapter, tables, { files, folders }));
    if (typeof source?.then === "function") throw new Error("components: this adapter's sourceIndex is asynchronous; build the index with loadIndex");
  }
  const approvedFiles = new Set(Object.keys(registry?.components ?? {}));
  const framesOf = (file) => registry?.components?.[file]?.frames ?? [];

  /* One read per file: its text answers every question asked of it, and is then dropped. */
  const texts = new Map();
  const found = new Map();
  const importedBy = new Map();
  const fileMtimes = {};
  const raw = {};
  /* The plain modules imports land on (a folder's index.ts), read once each for their re-exports; their times are kept with
     the component files', so an edited index.ts rebuilds the cache. */
  const modules = new Map();
  const moduleText = (at) => {
    if (!modules.has(at)) {
      try {
        modules.set(at, readFileSync(at, "utf8"));
        fileMtimes[rel(root, at)] = mtimeOf(at);
      } catch {
        modules.set(at, null);
      }
    }
    return modules.get(at);
  };
  for (const file of files) {
    const at = path.join(root, file);
    let text;
    try {
      text = readFileSync(at, "utf8");
    } catch {
      continue;
    }
    fileMtimes[file] = mtimeOf(at);
    texts.set(file, text);
    const sites = rawSites(text, jsxTable);
    if (Object.keys(sites).length > 0) raw[file] = sites;
    const imports = importsOf(text, at, root, moduleText);
    for (const target of imports) {
      if (!importedBy.has(target)) importedBy.set(target, []);
      importedBy.get(target).push(file);
    }
    const exports = hasJsx(text) ? [...new Set(exportedComponents(text))] : [];
    if (exports.length === 0) continue;
    found.set(file, {
      exports: exports.sort(),
      imports: imports.filter((one) => one !== file).sort(),
      approved: approvedFiles.has(file),
      frames: framesOf(file).slice(0, LIST_CAP),
      frameCount: framesOf(file).length,
      props: variantProps(text),
      doc: leadingDoc(text),
      decisions: decisionsIn(text),
      /* The components it draws, by name, from this project or a library: what tells a composition from a look-alike. */
      draws: [...new Set([...stripComments(text).matchAll(/<([A-Z][A-Za-z0-9_]*(?:\.[A-Z][A-Za-z0-9_]*)*)[\s/>]/g)].map((one) => one[1].split(".").at(-1)))].sort(),
      folder: file.includes("/") ? file.slice(0, file.lastIndexOf("/")) : ".",
    });
  }

  /* Importers, and one example from the approved design. A component's own file importing itself is not a use. */
  for (const [file, entry] of found) {
    const users = (importedBy.get(file) ?? []).filter((one) => one !== file).sort();
    entry.importers = users.length;
    entry.areas = new Set(users.map(areaOf)).size;
    entry.importedBy = users.slice(0, LIST_CAP);
    entry.example = null;
    const first = entry.exports[0];
    /* An approved call site first, because those pages are the ones worth copying; any call site otherwise. */
    for (const candidate of [...users.filter((one) => approvedFiles.has(one)), ...users]) {
      const text = texts.get(candidate);
      if (!text) continue;
      for (const name of entry.exports) {
        const site = drawnAt(text, name);
        if (!site) continue;
        entry.example = { file: candidate, line: site.line, text: site.text, name, approved: approvedFiles.has(candidate) };
        break;
      }
      if (entry.example) break;
    }
    if (entry.example === null && first) entry.example = null;

    /* What agents said about it in real work, from the older log. */
    entry.refused = entry.exports.reduce((sum, name) => sum + (knowledge.refusals.get(name) ?? 0), 0);
    entry.reasons = entry.exports
      .flatMap((name) => (knowledge.reasons.get(name) ?? []).map((one) => ({ ...one, name })))
      .sort((a, b) => String(b.at).localeCompare(String(a.at)))
      .slice(0, 3);
  }

  /* The other languages' parts, from the adapter's reader; never a TSX file, which the walk above owns. */
  const extraFolders = [];
  if (source) {
    for (const folder of source.folders ?? []) extraFolders.push(folder);
    const read = new Set([...(source.files ?? []), ...Object.keys(source.components ?? {}), ...Object.keys(source.raw ?? {})].filter((file) => !isTsxSource(file)));
    for (const file of [...read].sort()) {
      fileMtimes[file] = mtimeOf(path.join(root, file));
      let text = null;
      const given = source.components?.[file];
      const needsText = !source.raw?.[file] || (given && (given.doc === undefined || given.decisions === undefined));
      if (needsText) {
        try {
          text = readFileSync(path.join(root, file), "utf8");
        } catch {
          text = null;
        }
      }
      const language = languageOf(file);
      const sites = source.raw?.[file] ?? (text !== null && language && tables[language] ? countRaw(text, tables[language], language) : {});
      if (Object.keys(sites).length > 0) raw[file] = sites;
      if (!given || !Array.isArray(given.exports) || given.exports.length === 0) continue;
      const users = [...(given.importedBy ?? [])].sort();
      found.set(file, {
        imports: [],
        approved: approvedFiles.has(file),
        frames: framesOf(file).slice(0, LIST_CAP),
        frameCount: framesOf(file).length,
        props: {},
        /* Swift, Kotlin and Dart comment the way TypeScript does, so the file's own description and dated decisions read the same. */
        doc: text !== null ? leadingDoc(text) : null,
        decisions: text !== null ? decisionsIn(text) : [],
        draws: [],
        folder: file.includes("/") ? file.slice(0, file.lastIndexOf("/")) : ".",
        importers: users.length,
        areas: new Set(users.map(areaOf)).size,
        importedBy: users.slice(0, LIST_CAP),
        example: null,
        refused: given.exports.reduce((sum, name) => sum + (knowledge.refusals.get(name) ?? 0), 0),
        reasons: [],
        ...given,
        exports: [...new Set(given.exports)].sort(),
        importedBy: (given.importedBy ? [...given.importedBy].sort() : users).slice(0, LIST_CAP),
      });
    }
  }

  const components = {};
  for (const file of [...found.keys()].sort()) components[file] = found.get(file);
  const folderMtimes = {};
  for (const folder of [...folders, ...extraFolders]) folderMtimes[folder] = mtimeOf(path.join(root, folder));
  /* The table the raw counts were read with, recorded only when it is not the web's, so a web index keeps its shape. */
  const rawJobs = Object.assign({}, jsxTable, ...Object.values(tables));
  const webOnly = JSON.stringify(rawJobs) === JSON.stringify(RAW_CONTROLS.web);
  /* The older log, if a project still has one. */
  for (const known of knowledge.files ?? []) fileMtimes[known] = mtimeOf(path.join(root, known));

  const values = Object.values(components);
  return {
    version: INDEX_VERSION,
    builtAt: new Date().toISOString(),
    buildFrom: registry?.buildFrom ?? [],
    counts: {
      files: values.length,
      components: values.reduce((sum, one) => sum + one.exports.length, 0),
      approved: values.filter((one) => one.approved).length,
      today: values.filter((one) => !one.approved).length,
      unused: values.filter((one) => one.importers === 0).length,
      withProps: values.filter((one) => Object.keys(one.props).length > 0).length,
      /* How much of the system says when to use it: a decision beside its code, a description of its own, a reason from real work. */
      withDecision: values.filter((one) => one.decisions.length > 0).length,
      withReason: values.filter((one) => one.reasons.length > 0).length,
      withDoc: values.filter((one) => one.doc).length,
    },
    components,
    raw,
    ...(webOnly ? {} : { rawJobs }),
    files: fileMtimes,
    folders: folderMtimes,
  };
}

/**
 * The raw-control tables an index is read with. A React Native project whose adapter file is not in the skill yet (`file` null, as
 * `adapterFor` says) keeps today's web tags, so today's Expo canvases keep their look-alikes and copies until that file exists.
 */
const rawTablesOf = (adapter) => (adapter?.platform === "react-native" && adapter.file === null ? rawTableFor("web") : rawTableFor(adapter?.platform, adapter));

/** What an adapter's `sourceIndex` is handed: the platform, the raw-control tables, and what the TSX walk already read. */
function sourceContext(adapter, tables, walked) {
  return { platform: adapter.platform ?? null, stack: adapter.stack ?? null, appDir: adapter.appDir ?? ".", rawTable: tables, walked, skip: new Set(SKIP_DIRS) };
}

/** Is a cached index still the answer? Same version, same canvases named, every recorded modification time unchanged. */
function isFresh(cached, root, buildFrom) {
  if (!cached || cached.version !== INDEX_VERSION) return false;
  if (JSON.stringify(cached.buildFrom ?? []) !== JSON.stringify(buildFrom)) return false;
  /* A plain app's parts chosen under an older rule than its adapter's (`PARTS_RULE` in platforms/web-plain.mjs). */
  if (Object.values(cached.components ?? {}).some((one) => one?.jobs && one?.parts && one.partsRule !== PLAIN_PARTS_RULE)) return false;
  /* A new component file moves its folder's time and nothing else, so the folders are what catch an addition. */
  return timesHold(root, cached.files, cached.folders);
}

/**
 * The index for this project: the cache when nothing has changed, otherwise a fresh build, written back when it can be. The
 * project's adapter is found only when a build is needed (`adapter` passed in is used as given; null reads as today's web).
 */
export async function loadIndex({ root, canvasDir, cachePath, registry = null, settings, adapter }) {
  const built = registry;
  const buildFrom = built?.buildFrom ?? [];
  return cached(
    cachePath ?? path.join(canvasDir, "rounds", "components.json"),
    (value) => isFresh(value, root, buildFrom),
    async () => {
      let found = adapter;
      if (found === undefined) {
        try {
          found = await adapterFor(root, { settings });
        } catch {
          /* An adapter that does not load leaves today's reading, never a missing index. */
          found = null;
        }
      }
      const source = typeof found?.sourceIndex === "function" ? await found.sourceIndex(root, sourceContext(found, rawTablesOf(found), walkComponentFiles(root))) : undefined;
      return buildIndex({ root, registry: built, knowledge: readKnowledge(canvasDir), adapter: found, source });
    },
  );
}

/** The words of a phrase, lowercase, without the ones that carry no meaning in a search. */
export function words(phrase) {
  /* `one`, `few`, `some` and `any` are here because a question such as "one of a few exclusive choices" would otherwise
     match whatever is called `OnePageLayout`. */
  const stop = new Set(["a", "an", "the", "of", "for", "to", "in", "on", "with", "and", "or", "that", "this", "it", "is", "my", "our", "one", "few", "some", "any", "new", "all"]);
  return [...new Set(String(phrase).toLowerCase().split(/[^a-z0-9]+/).filter((one) => one.length > 1 && !stop.has(one)))];
}

/** A name split into its words: `RecordTable` is "record table", `task-list` is "task list". */
function nameWords(text) {
  return String(text)
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

/* A phone part's view and its style are named after the part (`BadgeView`, `PrimaryButtonStyle`), so in a file that is no web
   script the suffix says nothing of what it is. A web script's names keep every word, as they always have. */
const NAME_SUFFIXES = new Set(["view", "style"]);
const WEB_SCRIPT = /\.[cm]?[jt]sx?$/;

/** A part's name split into its words as `find` and `lookalikes` read it: `BadgeView` in a Swift file is "badge". */
function partWords(name, file) {
  const parts = nameWords(name);
  return parts.length > 1 && NAME_SUFFIXES.has(parts.at(-1)) && !WEB_SCRIPT.test(String(file ?? "")) ? parts.slice(0, -1) : parts;
}

/**
 * What to use for the thing described, best first.
 *
 * Each exported name is scored on its own, and a file is only as good as its best name: pooled together, a file with
 * hundreds of icon exports would top almost every search. A name is also judged on how much of it the question explains,
 * so `EmptyState` answers "an empty state" and `EmptyListIcon` does not.
 *
 * The weights, in order: the matched name is the strongest signal, then the file's own description, then its folder and
 * path. Being part of the approved design is worth more than any single word, because an approved part is the answer even
 * when a closer-named one sits in today's code. How much a part is used breaks the remaining ties.
 */
export function find(index, phrase, { cap = FIND_CAP, approvedOnly = false, system = {} } = {}) {
  const wanted = words(phrase);
  if (wanted.length === 0) return [];
  const scored = [];
  for (const [file, entry] of Object.entries(index.components)) {
    if (approvedOnly && !entry.approved) continue;
    const doc = words(entry.doc ?? "");
    /* A decision, a reason an agent wrote and the tab's own labels are the words of the problem, not of the code, so
       they are the one signal that can answer a question the names cannot. */
    const said = words(
      [
        ...(entry.decisions ?? []).slice(0, 12).map((one) => one.text),
        ...(entry.reasons ?? []).map((one) => one.reason),
        ...(system[file] ?? []).flatMap((set) => [set.name, set.group, ...(set.labels ?? [])]),
      ].join(" "),
    );
    const place = nameWords(file);
    /* The file's own signals, counted once however many names it exports. */
    let around = 0;
    for (const word of wanted) {
      if (doc.includes(word)) around += 4;
      else if (said.includes(word)) around += 4;
      else if (place.includes(word)) around += 3;
    }
    let best = 0;
    let matched = null;
    for (const name of entry.exports) {
      const parts = partWords(name, file);
      let hits = 0;
      let near = 0;
      for (const word of wanted) {
        if (parts.includes(word)) hits += 1;
        else if (word.length > 3 && parts.some((one) => one.startsWith(word) || word.startsWith(one))) near += 1;
      }
      if (hits === 0 && near === 0) continue;
      /* How much of the name the question explains: a whole name answered beats one word of a longer name. */
      const covered = parts.length === 0 ? 0 : hits / parts.length;
      const score = hits * 10 + near * 2 + covered * 8;
      if (score > best) {
        best = score;
        matched = name;
      }
    }
    /* A weak match is worse than none: a name has to carry a whole word of the question, or its description has to carry
       two. Nothing found is a true answer, and the caller says so and points at the listing. */
    const strong = best >= 10 || around >= 8;
    if (!strong) continue;
    let score = best + around;
    if (entry.approved) score += 12;
    /* A part of the design system is the shared vocabulary: it leads any other match of the same strength. A look-alike
       has a card too, but it is the part not to build from. */
    if ((system[file] ?? []).some((set) => !set.alike)) score += 10;
    score += Math.min(entry.importers, 10) / 10;
    scored.push({ file, score, matched: matched ?? entry.exports[0] ?? null, ...entry });
  }
  return scored.sort((a, b) => b.score - a.score || b.importers - a.importers).slice(0, cap);
}

/** One line for a component in a list: its names, where it is, and how much it is used. */
function oneLine(entry) {
  const names = entry.exports.slice(0, 3).join(", ") + (entry.exports.length > 3 ? `, +${entry.exports.length - 3}` : "");
  return `${names}  (${entry.file ?? ""})  ${entry.approved ? "approved, " : ""}used by ${entry.importers}`;
}

/** Everything an agent needs about one component, as lines. `all` prints every decision, not the newest three. */
export function describe(entry, file, system = {}, { all = false, judged = true } = {}) {
  const out = [];
  out.push(`${entry.exports.join(", ")}  (${file})`);
  for (const set of system[file] ?? [])
    out.push(
      set.alike
        ? `  on the Design System tab as a look-alike of ${set.alike.ofName}: ${set.name} (set "${set.id}", section "${set.group}"); use ${set.alike.ofName} instead`
        : `  on the Design System tab: ${set.name} (set "${set.id}", section "${set.group}")`,
    );
  /* The decisions first: they are the one thing the code's shape does not say, and the reason an agent is asking. */
  const decisions = entry.decisions ?? [];
  const shown = all ? decisions : decisions.slice(0, 3);
  for (const one of shown) out.push(`  decided ${one.at} (${file}:${one.line}): ${one.text}`);
  if (decisions.length > shown.length) out.push(`  ${decisions.length - shown.length} more decision(s): ${toolCommand("components.mjs")} show ${file}`);
  /* Approved or not means something only once a design to build from is named. */
  if (judged) out.push(entry.approved ? `  the approved design draws this, on ${entry.frameCount} frame(s)${entry.frames.length ? `: ${entry.frames.slice(0, 4).join(", ")}` : ""}` : "  today's code: new design does not build from this");
  if (entry.doc) out.push(`  ${entry.doc}`);
  for (const said of entry.reasons ?? []) out.push(`  said in real work (${said.file ?? "unknown file"}): ${said.reason}`);
  const props = Object.entries(entry.props);
  if (props.length > 0) out.push(`  props: ${props.map(([prop, values]) => `${prop}=${values.join("|")}`).join("  ")}`);
  out.push(`  used by ${entry.importers} file(s)${entry.importedBy.length ? `: ${entry.importedBy.slice(0, 4).join(", ")}` : ""}`);
  if (entry.example) out.push(`  example${judged ? ` (${entry.example.approved ? "approved" : "today's"})` : ""} ${entry.example.file}:${entry.example.line}: ${entry.example.text}`);
  return out;
}

/**
 * Look-alikes, by job. The shared part of a job is its most-used one; a look-alike that draws it is a composition (a
 * feature's dialog built on the shared Dialog), and one that does not is the same job built a second time, which is the
 * number to watch. The raw element is the job done with no part at all.
 */
export function lookalikes(index, system = {}) {
  const out = [];
  for (const [kind, { words: heads, tag: webTag }] of Object.entries(KINDS)) {
    /* The raw controls of this job: today's one web tag on a web index, every control of the job in another platform's table. */
    const jobs = index.rawJobs;
    const rawNames = jobs ? Object.keys(jobs).filter((name) => jobs[name] === kind) : webTag ? [webTag] : [];
    const tag = jobs ? (rawNames[0] ?? null) : webTag;
    const drawnRaw = (sites) => rawNames.reduce((sum, name) => sum + (sites[name] ?? 0), 0);
    /* A name that does this job: its last word, or the whole name (`ComboBox` is a combobox, not a box). */
    const doesJob = (name) => heads.includes(nameWords(name).at(-1)) || heads.some((head) => name.toLowerCase().endsWith(head));
    const files = [];
    for (const [file, entry] of Object.entries(index.components)) {
      /* An icon is a picture, never a second part: `SvgTag` draws a tag, it is not a tag pill. */
      if (/(?:^|\/)(?:svg|svgs|icons)\//i.test(file) || /^(?:svgs|icons)\.[a-z]+$/i.test(path.basename(file))) continue;
      const names = entry.exports.filter((name) => {
        if (/Icon$/.test(name) || /^Svg[A-Z]/.test(name)) return false;
        const parts = partWords(name, file);
        return parts.length > 0 && heads.includes(parts.at(-1));
      });
      /* It draws another part that does this job (`<Button>`, `<ComboBox>`, from the project or a library): built on the
         vocabulary, not again. */
      const composes = (entry.draws ?? []).some((drawn) => !entry.exports.includes(drawn) && doesJob(drawn));
      if (names.length > 0) files.push({ file, names, importers: entry.importers, imports: entry.imports ?? [], composes });
    }
    /* The raw element outside the shared part itself: `Button` drawing its own `<button>` is the one that should exist. */
    const rawUse = rawNames.length > 0 ? { sites: 0, files: 0 } : null;
    if (files.length === 0 && !Object.values(index.raw ?? {}).some((sites) => drawnRaw(sites) > 0)) continue;
    /* A file whose card on the Design System tab is another part is that part's file: `Select`'s file also exports
       `SelectScrollDownButton`, a piece of the select, not a second button. */
    const squash = (text) => text.toLowerCase().replace(/[^a-z0-9]/g, "");
    const pieceOf = (one) => (system[one.file] ?? []).some((set) => !one.names.some((name) => squash(name) === squash(set.name)));
    for (let i = files.length - 1; i >= 0; i -= 1) if (pieceOf(files[i])) files.splice(i, 1);
    /* The shared one: the part named for the job itself (`Card`), else the most used. A card on the tab says nothing about
       it, because every look-alike has a card too (`tabLookalikes`). */
    const rank = (one) => [one.names.some((name) => heads.includes(name.toLowerCase())) ? 1 : 0, one.importers];
    const best = [...files].sort((a, b) => rank(b)[0] - rank(a)[0] || rank(b)[1] - rank(a)[1])[0];
    /* A library's part on the tab doing this job (declared from its package, not a project file) is the shared one: every
       project part of the job that does not draw it is built again. */
    const library = Object.entries(system)
      .filter(([source]) => !index.components[source])
      .flatMap(([source, list]) => list.filter((set) => doesJob(String(set.name).replace(/\s+/g, ""))).map((set) => ({ name: set.name, file: source })))[0];
    const shared = library ? [] : best ? [best] : [];
    const sharedFiles = new Set(shared.map((one) => one.file));
    /* A part the shared one is built on (the primitive under a wrapper) is not a second one. */
    const under = new Set(shared.flatMap((one) => one.imports));
    const apart = files.filter((one) => !sharedFiles.has(one.file) && !under.has(one.file) && !one.imports.some((dep) => sharedFiles.has(dep)) && !one.composes);
    if (rawUse)
      for (const [file, sites] of Object.entries(index.raw ?? {}))
        if (drawnRaw(sites) > 0 && !sharedFiles.has(file) && !under.has(file)) {
          rawUse.sites += drawnRaw(sites);
          rawUse.files += 1;
        }
    out.push({
      kind,
      components: files.reduce((sum, one) => sum + one.names.length, 0),
      files: files.length,
      shared: library ? [{ name: library.name, file: library.file, importers: 0, library: true }] : shared.map((one) => ({ name: one.names[0], file: one.file, importers: one.importers })),
      apart: [...new Set(apart.map((one) => one.names[0]))].sort(),
      /* The same parts with their files, which is what the tab's cards are matched by (`tabLookalikes`). */
      apartParts: apart.map((one) => ({ name: one.names[0], names: one.names, file: one.file })),
      tag: tag ?? null,
      /* Every raw control counted for the job, on a platform with its own table (a web index keeps only `tag`). */
      ...(jobs ? { rawNames } : {}),
      raw: rawUse,
      /* The files the shared part is built on (the primitive under a wrapper): their raw element is the shared part's own. */
      under: [...under].sort(),
    });
  }
  return out.sort((a, b) => b.apart.length + (b.raw?.sites ?? 0) - (a.apart.length + (a.raw?.sites ?? 0)));
}

/**
 * The tab shows what the system has, look-alikes included: the point of the tab is to show a person where one job was built
 * twice, so a look-alike with no card would make it lie. `sets` are the sets as the capture is about to write them. Returns
 * the sets in tab order (each look-alike right after the shared part it duplicates), which shared part each look-alike
 * duplicates (`alike`, by set id), and what is wrong: a look-alike with no card, or one filed in another group.
 *
 * Kept apart: a look-alike stays when a dated comment in its own file says "kept apart from <the shared part>". Its card stays on the tab (the tab still shows what the system has) without a mark.
 */
export function tabLookalikes(index, sets) {
  const squash = (text) => text.toLowerCase().replace(/[^a-z0-9]/g, "");
  const system = {};
  for (const set of sets) (system[set.source] ??= []).push(set);
  const cardOf = (part) => (system[part.file] ?? []).find((set) => part.names.some((name) => squash(name) === squash(set.name)));
  const alike = new Map();
  const missing = [];
  const misplaced = [];
  for (const kind of lookalikes(index, system)) {
    const heads = KINDS[kind.kind]?.words ?? [];
    const apartFiles = new Set((kind.apartParts ?? []).map((part) => part.file));
    /* The shared part's card: the project's shared file, else a card that does the job from outside the project's own
       components (a library's Button, declared from its package), which is then the shared part. */
    const sharedCard =
      kind.shared.map((one) => (system[one.file] ?? []).find((set) => squash(set.name) === squash(one.name))).find(Boolean) ??
      sets.find((set) => !index.components[set.source] && !apartFiles.has(set.source) && heads.includes(nameWords(set.name.replace(/\s+/g, "")).at(-1))) ??
      null;
    /* A job with look-alikes shows its shared part too, or the look-alikes have nothing to be read beside. */
    if ((kind.apartParts ?? []).length > 0 && !sharedCard && kind.shared[0] && index.components[kind.shared[0].file])
      missing.push({ kind: kind.kind, name: kind.shared[0].name, file: kind.shared[0].file, of: null, group: null, shared: true });
    for (const part of kind.apartParts ?? []) {
      const card = cardOf(part);
      const of = sharedCard?.name ?? kind.shared[0]?.name ?? kind.kind;
      if (!card) {
        missing.push({ kind: kind.kind, name: part.name, file: part.file, of, group: sharedCard?.group ?? null });
        continue;
      }
      const kept = (index.components[part.file]?.decisions ?? []).some((one) => squash(one.text).includes(`keptapartfrom${squash(of)}`));
      alike.set(card.id, { kind: kind.kind, of: sharedCard?.id ?? null, ofName: of, ...(kept ? { kept: true } : {}) });
      if (sharedCard && card.group !== sharedCard.group)
        misplaced.push({ id: card.id, name: card.name, group: card.group, of: sharedCard.name, ofGroup: sharedCard.group });
    }
  }
  /* Declared order, except that a look-alike follows the shared part it duplicates, so the two read side by side. */
  const ordered = [];
  const after = new Map();
  for (const set of sets) {
    const of = alike.get(set.id)?.of;
    if (of && sets.some((one) => one.id === of)) (after.get(of) ?? after.set(of, []).get(of)).push(set);
  }
  const placed = new Set();
  const place = (set) => {
    if (placed.has(set.id)) return;
    placed.add(set.id);
    ordered.push(set);
    for (const next of after.get(set.id) ?? []) place(next);
  };
  for (const set of sets) if (!alike.get(set.id)?.of || !sets.some((one) => one.id === alike.get(set.id).of)) place(set);
  for (const set of sets) place(set);
  return { ordered, alike, missing, misplaced };
}

/**
 * The state of the design system, in numbers and names.
 *
 * Written for the second reader, a person: how much of the system the approved design actually uses, what carries no
 * variants, what nothing uses, and which names exist twice. Every line is read from the code, so none of it can drift.
 */
export function state(index, system = {}) {
  const entries = Object.entries(index.components).map(([file, one]) => ({ file, ...one }));
  const byName = new Map();
  for (const one of entries)
    for (const name of one.exports) {
      if (!byName.has(name)) byName.set(name, []);
      byName.get(name).push(one.file);
    }
  const twice = [...byName.entries()].filter(([, files]) => files.length > 1).sort((a, b) => b[1].length - a[1].length);
  const unused = entries.filter((one) => one.importers === 0).sort((a, b) => (a.file < b.file ? -1 : 1));
  const folders = new Map();
  for (const one of entries) folders.set(one.folder, (folders.get(one.folder) ?? 0) + 1);
  return {
    counts: index.counts,
    busiest: entries.sort((a, b) => b.importers - a.importers).slice(0, GROUP_CAP),
    folders: [...folders.entries()].sort((a, b) => b[1] - a[1]).slice(0, GROUP_CAP),
    twice: twice.slice(0, GROUP_CAP),
    twiceCount: twice.length,
    unused: unused.slice(0, GROUP_CAP),
    unusedCount: unused.length,
    lookalikes: lookalikes(index, system),
  };
}

/* ------------------------------------------------------------------ the command */

/* Run directly, the skill's link resolved (agents run it as ~/.claude/skills/design-canvas/tool/components.mjs). */
const runDirectly = (() => {
  try {
    return Boolean(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
})();
if (runDirectly) {
  const argv = withoutProject(process.argv.slice(2));
  /* A flag it does not know (`--help` included) reads and writes nothing: it prints the usage and stops. */
  const unknown = argv.filter((one, at) => one.startsWith("-") && !["--json", "--approved", "--keep"].includes(one) && argv[at - 1] !== "--keep");
  if (unknown.length > 0) {
    console.error(
      `components: ${unknown.join(", ")} is not a flag it takes. Usage:\n` +
        '  components.mjs find "<what it does>" [--approved] | show <file> | state | audit [--keep <id>] | --json',
    );
    process.exit(2);
  }
  /* The project this run works on (`--project`, else the git top of the working directory) and its canvas folder. */
  const { root, canvasDir } = projectFrom();
  await (await import("../scripts/catch-up.mjs")).startOfRun({ who: "components", root });
  const settings = loadSettings(canvasDir, "components");
  const index = await loadIndex({ root, canvasDir, settings });
  const command = argv[0] ?? (argv.includes("--json") ? "--json" : "state");

  if (argv.includes("--json")) {
    console.log(JSON.stringify(index, null, 2));
  } else if (command === "find") {
    const phrase = argv.slice(1).filter((one) => !one.startsWith("--")).join(" ");
    if (!phrase) {
      console.error('components: find takes words, for example: find "a menu of row actions"');
      process.exit(2);
    }
    const system = readSystem(canvasDir);
    const hits = find(index, phrase, { approvedOnly: argv.includes("--approved"), system });
    if (hits.length === 0) {
      console.log(
        `Nothing in this project matches "${phrase}". If it is a part other screens will need too (a button, a field, a menu), build it once as a shared component, then add its set to design-canvas/project/system.tsx and photograph it (${toolCommand("system-capture.mjs")} --only <set id>). Otherwise keep it local to the screen.`,
      );
    } else {
      console.log(`For "${phrase}", best first:\n`);
      for (const hit of hits) {
        for (const line of describe(hit, hit.file, system, { judged: index.buildFrom.length > 0 })) console.log(line);
        console.log("");
      }
      if (index.buildFrom.length > 0) console.log(`"approved" means the ${index.buildFrom.join(", ")} canvas(es) draw it.`);
    }
  } else if (command === "audit") {
    const { keepItem, writeAudit } = await import("./cleanup.mjs");
    const valueOf = (flag) => (argv.includes(flag) ? argv[argv.indexOf(flag) + 1] : undefined);
    const keep = valueOf("--keep");
    if (keep) {
      keepItem(canvasDir, keep);
      console.log(`cleanup: ${keep} is kept as it is, and is not offered again`);
    }
    let system;
    try {
      system = JSON.parse(readFileSync(path.join(canvasDir, "shots", "_system", "manifest.json"), "utf8"));
    } catch {
      console.error(`components: no Design System pictures yet, so there is nothing to audit: run ${toolCommand("system-capture.mjs")} first`);
      process.exit(1);
    }
    /* Each job's shared part, as the look-alikes name it, found on the Design System by its file and name. */
    const shared = Object.fromEntries(Object.entries(sharedParts(index, system)).map(([job, one]) => [job, one.set]));
    const { chromium } = await import("playwright");
    const browser = await chromium.launch();
    try {
      const { items, kept, found } = await writeAudit({ canvasDir, index, system, shared, jobOf, browser });
      const counts = {};
      for (const item of items) counts[item.kind] = (counts[item.kind] ?? 0) + 1;
      console.log(`cleanup: ${items.length} item(s) left of ${found}${kept ? `, ${kept} kept as they are` : ""} (${Object.entries(counts).map(([kind, n]) => `${n} ${kind}`).join(", ") || "nothing to clean up"}) in design-canvas/generated/cleanup.json`);
    } finally {
      await browser.close();
    }
  } else if (command === "show") {
    const file = argv[1];
    const entry = index.components[file];
    if (!entry) {
      console.error(`components: ${file ?? "(no file given)"} is not a component file in this project. Try: components.mjs find "<what it does>"`);
      process.exit(1);
    }
    for (const line of describe(entry, file, readSystem(canvasDir), { all: true, judged: index.buildFrom.length > 0 })) console.log(line);
  } else {
    const report = state(index, readSystem(canvasDir));
    const c = report.counts;
    console.log(`${c.files} component file(s), ${c.components} exported component(s)`);
    if (index.buildFrom.length > 0) console.log(`  ${c.approved} drawn by the approved design (${index.buildFrom.join(", ")}), ${c.today} are today's code`);
    console.log(`  ${c.withProps} carry variant props, ${c.withDecision} carry a dated decision, ${c.unused} are imported by nothing`);
    const tab = Object.values(readSystem(canvasDir)).flat();
    console.log(`  ${tab.length} set(s) on the Design System tab${tab.length ? `: ${tab.map((one) => one.name).join(", ")}` : ""}`);
    console.log(`\nLook-alikes (parts doing one job; the goal is one shared part per job):`);
    for (const one of report.lookalikes) {
      const parts = [];
      if (one.shared.length > 0) parts.push(`${one.files} ${one.kind} part(s); shared: ${one.shared.map((s) => `${s.name} (${s.file}, used by ${s.importers})`).join(", ")}`);
      if (one.apart.length > 0) parts.push(`${one.apart.length} built without it (${one.apart.slice(0, 8).join(", ")}${one.apart.length > 8 ? `, +${one.apart.length - 8}` : ""})`);
      if (one.raw?.sites) parts.push(`raw ${one.rawNames ? one.rawNames.join(", ") : `<${one.tag}>`} at ${one.raw.sites} place(s) in ${one.raw.files} file(s)`);
      console.log(`  ${parts.join("; ")}`);
    }
    console.log(`\nMost used:`);
    for (const one of report.busiest) console.log(`  ${oneLine(one)}`);
    console.log(`\nBiggest folders:`);
    for (const [folder, count] of report.folders) console.log(`  ${folder}  ${count} file(s)`);
    if (report.twiceCount > 0) {
      console.log(`\n${report.twiceCount} name(s) exist in more than one file, which is where an agent picks the wrong one:`);
      for (const [name, files] of report.twice) console.log(`  ${name}: ${files.join(", ")}`);
    }
    if (report.unusedCount > 0) {
      console.log(`\n${report.unusedCount} file(s) nothing imports:`);
      for (const one of report.unused) console.log(`  ${one.file}`);
    }
  }
}

