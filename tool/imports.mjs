/**
 * design-canvas — what a file imports, and where a name is really defined.
 *
 * `importItems` reads the imported and re-exported names of a file; `findDefinition` follows a name through barrels
 * (`index.ts`, `export * from`, `export { A as B } from`) to the file that defines it, up to five levels. `affected.mjs` uses
 * both to tell which frames a fix reaches, so one hook imported from a barrel does not tie a frame to everything the barrel
 * re-exports (references/traps.md 38).
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { resolveSpecifier } from "./closure.mjs";
import { stripComments } from "./component-exports.mjs";

/**
 * The imported or re-exported items of a text, one per name, with the specifier they come from. Whole statements marked
 * `import type` and individual names marked `type` carry `isType`. `import ... from`, `export ... from` and the dynamic
 * `import("spec")` count (the last as one item named `dynamic`: which name it takes from the module is only known at the
 * call site). Comments are taken out first, so a commented-out import is never read and a comment inside the braces of an
 * import does not hide it. Spaces are optional where the language allows it: `import{A}from"a"` is read.
 */
export function importItems(text) {
  const items = [];
  const src = stripComments(text);
  const re = /\b(import|export)(?=[\s{*])(\s+type(?=[\s{*]))?([\w$*\s,{}]*?)(?<![\w$])from\s*(["'])([^"']+)\4/g;
  for (const match of src.matchAll(re)) {
    const [, keyword, typeWord, clause, , specifier] = match;
    if (clause.trim() === "") continue;
    const statementType = Boolean(typeWord);
    const brace = /\{([^}]*)\}/.exec(clause);
    const outside = clause.replace(/\{[^}]*\}/, "").split(",").map((one) => one.trim()).filter(Boolean);
    if (brace) {
      for (const part of brace[1].split(",")) {
        const piece = part.trim();
        if (!piece) continue;
        const isType = statementType || /^type\s+/.test(piece);
        const [imported, local] = piece.replace(/^type\s+/, "").split(/\s+as\s+/).map((one) => one.trim());
        items.push({ keyword, specifier, imported, local: local ?? imported, isType });
      }
    }
    for (const one of outside) {
      const star = /^\*(?:\s*as\s+([\w$]+))?$/.exec(one);
      if (star) items.push({ keyword, specifier, imported: "*", local: star[1] ?? "*", isType: statementType });
      else if (/^[\w$]+$/.test(one)) items.push({ keyword, specifier, imported: "default", local: one, isType: statementType });
    }
  }
  for (const specifier of dynamicImportSpecifiers(src)) {
    items.push({ keyword: "import()", specifier, imported: "dynamic", local: "dynamic", isType: false });
  }
  return items;
}

/**
 * The specifiers of the dynamic `import("spec")` calls in a text (given with its comments already taken out where they stand
 * at a line start; the rest are skipped here). Block and line comments may stand around the specifier inside the parentheses
 * (a webpackChunkName comment before it, a note after it) and a trailing comma may follow it; none of that hides the import.
 * Anything else inside the parentheses (a variable, a concatenation, a second argument) is no literal import and is left out.
 * Walked by hand instead of with one big pattern, so a text full of unterminated comments costs one pass and not one per call.
 */
function dynamicImportSpecifiers(src) {
  const out = [];
  const n = src.length;
  /* Once a search for a comment's end has failed, no later comment can end either: never search again. */
  let noMoreBlockEnds = false;
  /* The index after the spaces and comments that start at `i`, or -1 when a comment never ends. */
  const skip = (from) => {
    let i = from;
    for (;;) {
      while (i < n && /\s/.test(src[i])) i++;
      if (src[i] === "/" && src[i + 1] === "*") {
        const end = noMoreBlockEnds ? -1 : src.indexOf("*/", i + 2);
        if (end === -1) {
          noMoreBlockEnds = true;
          return -1;
        }
        i = end + 2;
      } else if (src[i] === "/" && src[i + 1] === "/") {
        while (i < n && src[i] !== "\n" && src[i] !== "\r") i++;
      } else {
        return i;
      }
    }
  };
  const opening = /\bimport\s*\(/g;
  for (let match = opening.exec(src); match !== null; match = opening.exec(src)) {
    let i = skip(match.index + match[0].length);
    if (i === -1 || (src[i] !== '"' && src[i] !== "'")) continue;
    const quote = src[i];
    const end = src.indexOf(quote, i + 1);
    const specifier = end === -1 ? "" : src.slice(i + 1, end);
    if (specifier === "" || /["']/.test(specifier)) continue;
    i = skip(end + 1);
    if (i !== -1 && src[i] === ",") i = skip(i + 1);
    if (i !== -1 && src[i] === ")") out.push(specifier);
  }
  return out;
}

/** The names in the braces of an export list: `A, B as C, type D` gives [{ orig: "A", exported: "A" }, { orig: "B", exported: "C" }]. */
function exportNames(list) {
  const out = [];
  for (const part of list.split(",")) {
    if (/^\s*type\s/.test(part)) continue;
    const [orig, exported] = part.trim().split(/\s+as\s+/).map((one) => one.trim());
    if (orig) out.push({ orig, exported: exported ?? orig });
  }
  return out;
}

/**
 * What a module (given without comments) says about its exports: `defined`, the names it declares itself (`default` too), and
 * `edges`, the places it re-exports from: `export * from`, `export { a as b } from`, `export * as ns from`, and the
 * `import { A } from "./a"; export { A }` spelling of the same thing.
 */
function describeExports(plain) {
  const defined = new Set();
  const edges = [];
  if (/\bexport\s+default\b/.test(plain)) defined.add("default");
  for (const m of plain.matchAll(/\bexport\s+(?:declare\s+)?(?:async\s+)?(?:function\s*\*?|abstract\s+class|class|const|let|var|enum|type|interface)\s+([A-Za-z_$][\w$]*)/g)) defined.add(m[1]);
  for (const m of plain.matchAll(/\bexport\s*\*\s*(?:as\s+([\w$]+)\s*)?from\s*(["'])([^"']+)\2/g)) edges.push({ star: true, ns: m[1] ?? null, spec: m[3], names: [] });
  for (const m of plain.matchAll(/\bexport\s*(type\s+)?\{([^}]*)\}\s*from\s*(["'])([^"']+)\3/g)) {
    if (!m[1]) edges.push({ star: false, ns: null, spec: m[4], names: exportNames(m[2]) });
  }
  const bound = new Map();
  for (const one of importItems(plain)) if (one.keyword === "import" && !one.isType && one.imported !== "*") bound.set(one.local, one);
  for (const m of plain.matchAll(/\bexport\s*\{([^}]*)\}(?!\s*from\b)/g)) {
    for (const { orig, exported } of exportNames(m[1])) {
      const imported = bound.get(orig);
      if (imported) edges.push({ star: false, ns: null, spec: imported.specifier, names: [{ orig: imported.imported, exported }] });
      else defined.add(exported);
    }
  }
  return { defined, edges };
}

/* A module's exports by its text: the same text always says the same thing, so a file read again is never parsed again. */
const exportsByText = new Map();
function exportsOf(text) {
  let found = exportsByText.get(text);
  if (!found) {
    found = describeExports(stripComments(text));
    exportsByText.set(text, found);
  }
  return found;
}

/** How many re-exports are followed before giving up: a barrel that re-exports a barrel that re-exports a barrel, five deep. */
const MAX_REEXPORT_DEPTH = 5;

/**
 * The file that really defines `name` as imported from the module at `at`: that module itself when it declares the name, else
 * the file its `export ... from` statements lead to, followed up to five levels, with a guard against a cycle (two barrels
 * that export each other). `{ at, text, name }` (the name as it is called where it is defined, so `default` for a default
 * export), or null when it cannot be found (a package, an unreadable file, nothing exports it).
 */
export function findDefinition({ at, name, root, readText, depth = 0, seen = new Set() }) {
  const key = `${at}|${name}`;
  if (depth > MAX_REEXPORT_DEPTH || seen.has(key) || !/\.(tsx?|jsx?|mjs)$/.test(at)) return null;
  seen.add(key);
  let text;
  try {
    text = readText(at);
  } catch {
    return null;
  }
  const { defined, edges } = exportsOf(text);
  if (defined.has(name)) return { at, text, name };
  for (const edge of edges) {
    const next = resolveSpecifier(edge.spec, at, root);
    if (next === null) continue;
    if (edge.star) {
      /* `export *` never carries the default export; `export * as ns` makes a namespace, which is not one component. */
      if (edge.ns !== null || name === "default") continue;
      const found = findDefinition({ at: next, name, root, readText, depth: depth + 1, seen });
      if (found) return found;
    } else {
      for (const { orig, exported } of edge.names) {
        if (exported !== name) continue;
        const found = findDefinition({ at: next, name: orig, root, readText, depth: depth + 1, seen });
        if (found) return found;
      }
    }
  }
  return null;
}
