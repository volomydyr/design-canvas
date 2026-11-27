/**
 * design-canvas — the adapter of a React app outside Next (React Router, TanStack Router, wouter or none, built by Vite or
 * webpack), and the shared base of the other framework adapters (web-vue.mjs, web-svelte.mjs, web-angular.mjs import
 * `frameworkAdapter` from here).
 *
 * What a framework app gets, beside today's web pipeline (see tool/platforms/index.mjs for the hooks):
 *
 *   option        the stack's option files and their registry: React keeps today's `<n>-<name>.tsx` and generated/explore.tsx;
 *                 Vue, Svelte and Angular write `<n>-<name>.vue|.svelte|.ts` and generated/explore.<stack>.ts
 *   slotForm      the lines that wrap an element in the stack's slot, each a local line the overlay keeps out of every commit
 *   routeFiles    the app's pages, read from its router's own declaration (route objects, `<Route>` elements, file routes)
 *   lintOption    (Vue, Svelte, Angular) the .tsx check's rules on markup options (`markupLint`)
 *   specimenSource  (Vue, Svelte, Angular) the generated specimen sets in the stack's own form (`specimenText`)
 *   installPlan   the runtime states starter; once an exploration or a Design System set exists, the stack's slot, registry and
 *                 specimen stubs, and the page slot around the router outlet as marked lines (a to-do when the outlet is not one
 *                 clear line); a new canvas's dev server address; the kit the app compiles
 *
 * The page slot is the stack's slot named `*page` (React: `CanvasPage`) around the router outlet: a whole-page option and the
 * Design System specimen render inside it, so they keep the app's providers, layout and CSS. It answers both the address a frame
 * carries today (`/design-canvas/explore/<slug>/<question>/<option>?state=`, `/design-canvas/system/<ids>`) and the query form
 * (`<page>?explore=...&state=...`, `?design-canvas-system=<ids>`).
 *
 * Only `node:` modules and tool files are imported: the hook, the component index and the round load adapters.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

import { resolveSpecifier } from "../closure.mjs";
import { bespokeMarks, excusedUses } from "../copies-guard.mjs";
import { outermostAt, slotForm as jsxSlotForm } from "../explore-map.mjs";
import { cssPropertyNames, drawnSvg, handDrawnControl, importProblem as optionImportProblem, isDataPicture, placesOrPaints, productClasses, RAW_TAGS, READ_ATTRIBUTES, unknownClasses } from "../option-lint.mjs";
import { platformOf } from "../stack.mjs";

export const LOCAL = "design-canvas:local";
/** The page slot's name: a slot of this name holds whole-page options and the Design System specimen. */
export const PAGE_SLOT = "*page";

/* ------------------------------------------------------------------ files */

const readText = (file) => {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return null;
  }
};
const posix = (file) => file.split(path.sep).join("/");
/** Folders never read for routes or outlets: installed packages, build output, framework caches, the canvas's own folder. */
const SKIPPED = new Set(["node_modules", "dist", "build", "out", "coverage", "design-canvas", ".canvas-build", ".svelte-kit", ".nuxt", ".output", ".angular", ".git"]);

/** Every file under `dir` whose name ends in one of `exts`, project-relative to `root`, sorted. */
export function filesUnder(root, dir, exts) {
  const found = [];
  const walk = (at) => {
    let items;
    try {
      items = readdirSync(at, { withFileTypes: true });
    } catch {
      return;
    }
    for (const one of items) {
      if (one.name.startsWith(".") || SKIPPED.has(one.name)) continue;
      const full = path.join(at, one.name);
      if (one.isDirectory()) walk(full);
      else if (exts.some((ext) => one.name.endsWith(ext))) found.push(posix(path.relative(root, full)));
    }
  };
  walk(path.join(root, dir));
  return found.sort();
}

/** The import specifier from project file `from` to project file `to`, always starting with `./` or `../`. */
export function importFrom(from, to) {
  const spec = posix(path.relative(path.dirname(from), to));
  return spec.startsWith(".") ? spec : `./${spec}`;
}

/** The app's folder, project-relative (`.` unless a workspace of a monorepo decided). */
const appOf = (ctx) => (ctx?.appDir && ctx.appDir !== "." ? posix(ctx.appDir) : "");
const inApp = (ctx, rel) => (appOf(ctx) ? `${appOf(ctx)}/${rel}` : rel);

/* ------------------------------------------------------------------ routes */

/** Comments out of source text, so a route written in one is not read. A `//` inside a string with no space before it stays. */
const withoutComments = (text) => text.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/(^|\s)\/\/.*$/gm, "$1");

/** A route path joined to its parent's: an absolute child stands alone, an empty one is its parent. */
function joinRoute(base, part) {
  if (part.startsWith("/")) return part.replace(/\/+$/, "") || "/";
  const joined = `${base.replace(/\/+$/, "")}/${part}`.replace(/\/+$/, "");
  return joined.startsWith("/") ? joined || "/" : `/${joined}`;
}
const catchAll = (part) => part.includes("*");

/**
 * The paths of a route declaration written as objects (React Router, Vue Router, Angular `Routes`): every object with a `path`,
 * joined to the paths of the objects whose `children` hold it; an object with `redirectTo` and a catch-all are left out.
 */
export function objectRoutes(text) {
  const routes = [];
  const objects = [];
  const bases = [{ base: "/", depth: 0 }];
  let depth = 0;
  const tokens = /\b(path)\s*:\s*(["'`])([^"'`]*)\2|\b(redirectTo)\s*:|\b(children)\s*:\s*\[|([{}[\]])/g;
  for (const match of withoutComments(text).matchAll(tokens)) {
    const top = objects[objects.length - 1];
    if (match[1]) {
      if (top) top.path = match[3];
    } else if (match[4]) {
      if (top) top.redirect = true;
    } else if (match[5]) {
      depth += 1;
      bases.push({ base: joinRoute(top?.base ?? "/", top?.path ?? ""), depth });
    } else if (match[6] === "{") objects.push({ base: bases[bases.length - 1].base, path: undefined, redirect: false });
    else if (match[6] === "}") {
      const done = objects.pop();
      if (done && typeof done.path === "string" && !done.redirect && !catchAll(done.path)) routes.push(joinRoute(done.base, done.path));
    } else if (match[6] === "[") depth += 1;
    else if (match[6] === "]") {
      if (bases.length > 1 && bases[bases.length - 1].depth === depth) bases.pop();
      depth -= 1;
    }
  }
  return routes;
}

/** The end of a JSX tag that starts at `from` (its `<`): the index of its closing `>`, braces inside it skipped. */
function tagEnd(text, from) {
  let braces = 0;
  for (let at = from + 1; at < text.length; at += 1) {
    const char = text[at];
    if (char === "{") braces += 1;
    else if (char === "}") braces -= 1;
    else if (char === ">" && braces === 0) return at;
  }
  return -1;
}

/** The paths of `<Route path="...">` elements (React Router's JSX, wouter), nested ones joined to their parent's. */
export function jsxRoutes(text) {
  const routes = [];
  const bases = ["/"];
  const source = withoutComments(text);
  const tags = /<Route\b|<\/Route\s*>/g;
  let match;
  while ((match = tags.exec(source))) {
    if (match[0].startsWith("</")) {
      if (bases.length > 1) bases.pop();
      continue;
    }
    const end = tagEnd(source, match.index);
    if (end < 0) break;
    const tag = source.slice(match.index, end + 1);
    tags.lastIndex = end + 1;
    const own = /\bpath\s*=\s*\{?\s*(["'`])([^"'`]*)\1/.exec(tag)?.[2];
    const base = bases[bases.length - 1];
    const route = own === undefined ? base : joinRoute(base, own);
    if (own !== undefined && !catchAll(own)) routes.push(route);
    if (!/\/>$/.test(tag)) bases.push(route);
  }
  return routes;
}

/** The routes of a file-routed app: each page file under `dir`, its folders as the address (`(group)` folders vanish). */
function fileRoutes(root, dir, page, { segment = (name) => name } = {}) {
  return filesUnder(root, dir, [page.ext])
    .filter((file) => page.test(path.posix.basename(file)))
    .map((file) => {
      const parts = path.posix.relative(dir, file).split("/");
      const name = page.name(parts.pop());
      const segments = [...parts, ...(name ? [name] : [])].map(segment).filter((one) => one && !/^\(.*\)$/.test(one));
      return { route: `/${segments.join("/")}`, file };
    });
}

/** Routes as `[{ route, file, dynamic }]`, one per address, sorted by address. */
function routeList(found) {
  const seen = new Map();
  for (const one of found) if (!seen.has(one.route)) seen.set(one.route, one.file);
  return [...seen.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([route, file]) => ({ route, file, dynamic: /\[|\{|(^|\/):/.test(route) }));
}

/** The routes declared in the source files under `dir` that import from `imports` (a pattern on the module name). */
function declaredRoutes(root, dir, exts, imports, read) {
  const found = [];
  for (const file of filesUnder(root, dir, exts)) {
    const text = readText(path.join(root, file)) ?? "";
    if (!new RegExp(`from\\s+["'](?:${imports.source})["']`).test(text)) continue;
    for (const route of read(text)) found.push({ route, file });
  }
  return found;
}

/* ------------------------------------------------------------------ the page slot around the router outlet */

/** Each line of the app's files that is a router outlet on a line of its own: `[{ file, line, indent }]` (line 1-based). */
function outletLines(root, ctx, spec) {
  const found = [];
  for (const file of filesUnder(root, inApp(ctx, "src"), spec.outlet.exts)) {
    const lines = (readText(path.join(root, file)) ?? "").split("\n");
    lines.forEach((line, at) => {
      if (spec.outlet.line.test(line)) found.push({ file, line: at + 1, indent: /^\s*/.exec(line)[0] });
    });
  }
  return found;
}

/** `text` with `lines` put in after the line at `index` (0-based; -1 puts them first). */
const insertAfter = (text, index, lines) => {
  const all = text.split("\n");
  all.splice(index + 1, 0, ...lines);
  return all.join("\n");
};

/** A project file's text, or "" when it cannot be read. */
export const readSource = (root, file) => readText(path.join(root, file)) ?? "";

/**
 * `text` with an import line put into the component script whose opening line `scriptLine` matches (Vue's `<script setup>`,
 * Svelte's instance `<script>`), as the script's first line at the indentation of the line after it; null when there is no such
 * script, so the installer prints the lines as a to-do.
 */
export function scriptImport(text, line, scriptLine) {
  const lines = text.split("\n");
  const at = lines.findIndex((one) => scriptLine.test(one));
  if (at < 0) return null;
  const indent = /^\s*/.exec(lines[at + 1] ?? "")[0];
  return insertAfter(text, at, [`${indent}${line}`]);
}

/** The text with the outlet wrapped in the page slot's two lines, or null unless the file has exactly one outlet line. */
function wrapOutlet(text, spec, close) {
  const lines = text.split("\n");
  const at = lines.map((line, index) => (spec.outlet.line.test(line) ? index : -1)).filter((index) => index >= 0);
  if (at.length !== 1) return null;
  const indent = /^\s*/.exec(lines[at[0]])[0];
  lines.splice(at[0] + 1, 0, `${indent}${close(lines, at[0])}`);
  lines.splice(at[0], 0, `${indent}${spec.page.open}`);
  return lines.join("\n");
}

/** Where an import line goes in a script: after the last import statement, else at the top. Returns the 0-based index to insert after. */
function afterImports(lines, from = 0, to = lines.length) {
  let last = from - 1;
  for (let at = from; at < to; at += 1) if (/^\s*import\b.*["'];?\s*$|^\s*\}\s*from\s*["'][^"']+["'];?\s*$/.test(lines[at])) last = at;
  return last;
}

/**
 * The page slot as install-plan lines: `{ localLines, todo }`. One outlet in the app gets its marked lines (and the slot's import in
 * that file, or in the component file beside its template); none or several is a to-do with the exact lines to write.
 */
function pageSlotPlan(root, ctx, spec) {
  const outlets = outletLines(root, ctx, spec);
  const slotFile = `design-canvas/project/${spec.page.file}`;
  const imports = spec.page.importText?.(`<path to>/${slotFile}`) ?? `With the import, also marked: ${spec.page.importLine(`<path to>/${slotFile}`)}`;
  const lines = `\n      ${spec.page.open}\n      ...${spec.outlet.words}...\n      ${spec.page.closeInside}\n    ${imports}`;
  if (outlets.length !== 1) {
    const where = outlets.map((one) => `${one.file}:${one.line}`);
    const named = where.length > 1 ? `${where.slice(0, -1).join(", ")} and ${where[where.length - 1]}` : "";
    return {
      localLines: [],
      todo: [
        outlets.length === 0
          ? `the page slot has no place: this ${spec.label} app has no router outlet (${spec.outlet.words}) on a line of its own, so whole-page options and the Design System specimen have nowhere to draw. Wrap the element that holds the app's pages in two lines that never reach a commit:${lines}`
          : `the page slot goes around the one router outlet that holds the app's pages, and there are ${outlets.length}: ${named}. Wrap that one in two lines that never reach a commit:${lines}`,
      ],
    };
  }
  const [outlet] = outlets;
  const todo = `wrap ${spec.outlet.words} at line ${outlet.line} in the canvas's page slot, on lines that never reach a commit:${lines}`;
  const close = (all, at) => (spec.page.closeOutermost && outermostAt(all.join("\n"), at + 1) ? spec.page.closeOutermost : spec.page.closeInside);
  const importer = spec.page.importInto ? spec.page.importInto(outlet.file) : outlet.file;
  const importLine = spec.page.importLine(importFrom(importer, slotFile));
  const wrap = {
    file: outlet.file,
    has: (text) => spec.page.has(text),
    add: (text) => {
      const wrapped = wrapOutlet(text, spec, close);
      return wrapped && importer === outlet.file ? spec.page.addImport(wrapped, importLine) : wrapped;
    },
    todo,
  };
  if (importer === outlet.file) return { localLines: [wrap], todo: [] };
  const imported = { file: importer, has: (text) => spec.page.hasImport(text), add: (text) => spec.page.addImport(text, importLine), todo: spec.page.importTodo(importLine) };
  return { localLines: [wrap, imported], todo: [] };
}

/* ------------------------------------------------------------------ options and their registry */

/**
 * The registry of a stack whose options are components of its own kind, as text: every option imported relative to
 * design-canvas/generated/ (with the module's own `states` and `page`), under its `<slug>/<question>/<option>` key. `stack` is
 * `{ file, component: { from, name, type }, keepExt }`. With no options, the starter's shape.
 */
export function registryText(stack, options, { header }) {
  const imports = options.map((one, at) => {
    const rel = posix(path.join("..", "project", "explore", one.slug, one.question, path.basename(one.file)));
    return `import O${at + 1}, * as o${at + 1} from ${JSON.stringify(stack.keepExt ? rel : rel.replace(/\.ts$/, ""))};`;
  });
  const entries = options.map((one, at) => `  ${JSON.stringify(one.key)}: entry(O${at + 1}, o${at + 1}),`);
  return `/**
${header}
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import type { ${stack.component.name} } from ${JSON.stringify(stack.component.from)};
${imports.length ? `\n${imports.join("\n")}\n` : ""}
/* An option is a component that takes the frame's \`state\` and the real screen's \`props\` (an object); its module says which states it
   draws (\`export const states = [...]\`) and, for a whole page, which (\`export const page\`). */
export type CanvasOption = { component: ${stack.component.type}; states: readonly string[]; page?: boolean | string };
export const entry = (component: ${stack.component.type}, module: Record<string, unknown>): CanvasOption => ({
  component,
  states: Array.isArray(module.states) ? module.states : [],
  page: typeof module.page === "string" || module.page === true ? module.page : undefined,
});

export const OPTIONS: Record<string, CanvasOption> = {${entries.length ? `\n${entries.join("\n")}\n` : ""}};
`;
}

/** The written registry's header: what writes it. */
const WRITTEN = ` * Every exploration option the app renders, keyed \`<slug>/<question>/<option>\`. Written by snap.mjs --explore and the canvas's
 * hook from the files under design-canvas/project/explore/; never edited.`;

/** The option record of a stack whose options are files of `ext` and whose registry is `stack.file` (under design-canvas/). */
export function optionRecord(ext, stack) {
  const escaped = ext.replace(/\./g, "\\.");
  return {
    ext,
    file: (n, name) => `${n}-${name}${ext}`,
    pattern: new RegExp(`^\\d+-[a-z0-9-]+${escaped}$`),
    idOf: (file) => path.basename(file, ext),
    registry: (options) => ({ file: stack.file, text: registryText(stack, options, { header: WRITTEN }) }),
  };
}

/* ------------------------------------------------------------------ the option check (Vue, Svelte, Angular) */

/* The .tsx check's rules (option-lint.mjs `RAW_TAGS`, `READ_ATTRIBUTES`, `importProblem`) are read from that file, so the markup
   check and the .tsx check never drift apart. */
const ENTITIES = { apos: "'", quot: '"', amp: "&", lt: "<", gt: ">", nbsp: " ", rsquo: "\u2019", lsquo: "\u2018", ldquo: "\u201c", rdquo: "\u201d", hellip: "\u2026", mdash: "\u2014", ndash: "\u2013", middot: "\u00b7" };
const decode = (text) => String(text).replace(/&([a-z]+);/gi, (whole, name) => ENTITIES[name.toLowerCase()] ?? whole);
const squeeze = (text) => text.toLowerCase().replace(/\s+/g, " ").trim();

/** The 1-based line of `offset` in `text`. */
export const lineAt = (text, offset) => text.slice(0, Math.max(0, offset)).split("\n").length;

/** The index of the bracket closing the one at `from` (`{` or `[`), strings skipped; -1 when it does not close. */
function closing(text, from) {
  const open = text[from];
  const close = open === "{" ? "}" : "]";
  let depth = 0;
  let quote = null;
  for (let at = from; at < text.length; at += 1) {
    const char = text[at];
    if (quote) {
      if (char === "\\") at += 1;
      else if (char === quote) quote = null;
      continue;
    }
    if (char === '"' || char === "'" || char === "`") quote = char;
    else if (char === open) depth += 1;
    else if (char === close && (depth -= 1) === 0) return at;
  }
  return -1;
}

/** A plain-text string literal's value (`"x"`, `'x'`, a backtick string with no `${`), or null. */
const literal = (code) => {
  const match = /^(["'])((?:\\.|(?!\1).)*)\1$|^`([^`$]*)`$/s.exec(code.trim());
  return match ? (match[2] ?? match[3]) : null;
};

/**
 * The option module's own exports, read as written: `option` (its plain-text fields), `states` (a list of plain-text ids, or
 * null ids when it is not one), `page` (`true`, an address, or undefined when written otherwise), each with the offset it was
 * found at; a name left out is not exported.
 */
function moduleExports(code, offset) {
  const found = {};
  for (const match of code.matchAll(/\bexport\s+const\s+(option|states|page)\b\s*(?::[^=]+)?=\s*/g)) {
    const at = match.index + match[0].length;
    const name = match[1];
    if (name === "option") {
      const end = code[at] === "{" ? closing(code, at) : -1;
      const fields = {};
      if (end > 0)
        for (const one of code.slice(at + 1, end).matchAll(/(?:^|[,{\s])(["']?)([A-Za-z_$][\w$]*)\1\s*:\s*("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`[^`$]*`)/g)) fields[one[2]] = literal(one[3]);
      found.option = { at: offset + match.index, object: end > 0, fields };
    } else if (name === "states") {
      const end = code[at] === "[" ? closing(code, at) : -1;
      const ids = end > 0 ? code.slice(at + 1, end).split(",").map((one) => one.trim()).filter(Boolean).map(literal) : [null];
      found.states = { at: offset + match.index, ids: ids.every((one) => one !== null) ? ids : null };
    } else {
      const value = /^(?:true\b|(["'`])[^"'`]*\1)/.exec(code.slice(at))?.[0];
      found.page = { at: offset + match.index, value: value === "true" ? true : value ? literal(value) : undefined };
    }
  }
  return found;
}

/** The imports of script code: `[{ spec, names, typeOnly, at }]`, `at` an offset into the file. */
function scriptImports(code, offset) {
  const found = [];
  for (const match of code.matchAll(/\bimport\s+(type\s+)?([^"';]*?)\s*from\s*["']([^"']+)["']|\bimport\s*["']([^"']+)["']/g)) {
    const clause = (match[2] ?? "").trim();
    const names = [];
    const head = /^([A-Za-z_$][\w$]*)/.exec(clause)?.[1];
    if (head) names.push(head);
    for (const one of /\{([^}]*)\}/.exec(clause)?.[1].split(",") ?? []) {
      const name = one.replace(/^\s*type\s+/, "").split(/\s+as\s+/).pop().trim();
      if (name) names.push(name);
    }
    const star = /\*\s*as\s+([A-Za-z_$][\w$]*)/.exec(clause)?.[1];
    if (star) names.push(star);
    found.push({ spec: match[3] ?? match[4], names, typeOnly: Boolean(match[1]), at: offset + match.index });
  }
  return found;
}

/** Names the code binds itself: functions, classes and variables. */
const definedNames = (code) => new Set([...code.matchAll(/\b(?:function|class|const|let|var)\s+([A-Za-z_$][\w$]*)/g)].map((one) => one[1]));

/**
 * Why one import would break the build, or null: the .tsx check's rule (option-lint.mjs `importProblem`), with SvelteKit's `$lib/`
 * read as the app's src/lib.
 */
function importProblem(spec, file, root, typeOnly) {
  const lib = spec.startsWith("$lib/") ? path.join(root, "src", "lib", spec.slice(5)) : null;
  const resolved = lib ? ([lib, `${lib}.ts`, `${lib}.js`].find((one) => existsSync(one)) ?? null) : resolveSpecifier(spec.split("?")[0], file, root);
  return optionImportProblem(spec, file, resolved, root, typeOnly, { inProject: lib !== null });
}

/**
 * The elements and words of markup, comments blanked: `{ tags: [{ name, attrs, at, empty }], texts: [{ text, at }] }`, offsets
 * into the file. `expression` takes the stack's template expressions out of text (`{{ }}`, Svelte's `{ }`, Angular's
 * `@if (...) {`). An attribute's value is null when it is bound to code.
 */
function scanMarkup(markup, offset, expression) {
  const tags = [];
  const texts = [];
  const open = [];
  const source = markup.replace(/<!--[\s\S]*?-->/g, (one) => " ".repeat(one.length));
  /* Svelte's `{#each}...{/each}` and Angular's `@for (...) { ... }`: what lies inside is drawn once per item. */
  const loopRanges = [];
  const eachOpen = [];
  for (const hit of source.matchAll(/\{#each\b|\{\/each\}/g)) {
    if (hit[0] === "{#each") eachOpen.push(hit.index);
    else if (eachOpen.length > 0) loopRanges.push([eachOpen.pop(), hit.index]);
  }
  for (const hit of source.matchAll(/@for\s*\([^)]*\)\s*\{/g)) {
    let depth = 0;
    for (let k = hit.index + hit[0].length - 1; k < source.length; k += 1) {
      if (source[k] === "{") depth += 1;
      else if (source[k] === "}" && --depth === 0) {
        loopRanges.push([hit.index, k]);
        break;
      }
    }
  }
  let text = "";
  let textAt = 0;
  const flush = () => {
    const words = decode(expression(text)).replace(/\s+/g, " ").trim();
    if (words) texts.push({ text: words, at: offset + textAt });
    text = "";
  };
  const touch = () => {
    for (const one of open) one.empty = false;
  };
  let at = 0;
  while (at < source.length) {
    const char = source[at];
    if (char === "<" && /[A-Za-z/]/.test(source[at + 1] ?? "")) {
      flush();
      let end = at + 1;
      let quote = null;
      let braces = 0;
      for (; end < source.length; end += 1) {
        const one = source[end];
        if (quote) {
          if (one === quote) quote = null;
        } else if (one === '"' || one === "'") quote = one;
        else if (one === "{") braces += 1;
        else if (one === "}") braces -= 1;
        else if (one === ">" && braces <= 0) break;
      }
      const body = source.slice(at + 1, end);
      if (body.startsWith("/")) {
        const name = body.slice(1).trim();
        const last = open.findLastIndex((one) => one.name === name);
        if (last >= 0) open.splice(last);
      } else {
        touch();
        const name = /^[A-Za-z][\w:.-]*/.exec(body)?.[0] ?? "";
        const attrs = [];
        for (const one of body.slice(name.length).matchAll(/([^\s=/>]+)(?:\s*=\s*("[^"]*"|'[^']*'|\{[^}]*\}|[^\s>]+))?/g)) {
          const raw = one[2];
          const plain = raw === undefined ? "" : /^["']/.test(raw) ? raw.slice(1, -1) : null;
          const bound = /^(?::|v-bind:|v-|@|\[|\(|#|bind:|on:)/.test(one[1]) || plain === null || plain.includes("{");
          attrs.push({ name: one[1].replace(/^(?::|v-bind:|\[|bind:)|\]$/g, ""), value: bound ? null : plain, written: one[1], raw: raw ?? null });
        }
        /* Drawn once per item of a list: under a `v-for` or `*ngFor` element, or inside Svelte's `{#each}` or Angular's `@for`. */
        const loops = attrs.some((one) => one.written === "v-for" || one.written === "*ngFor");
        const many = loops || open.some((one) => one.loops) || loopRanges.some(([from, to]) => at >= from && at < to);
        const tag = { name, attrs, at: offset + at, empty: true, loops, many };
        tags.push(tag);
        if (!body.trimEnd().endsWith("/")) open.push(tag);
      }
      at = end + 1;
      textAt = at;
      continue;
    }
    if (!text) textAt = at;
    if (char.trim()) touch();
    text += char;
    at += 1;
  }
  flush();
  return { tags, texts };
}

/** The elements an <svg> draws with. */
const SVG_PARTS = new Set(["g", "path", "rect", "circle", "ellipse", "line", "polyline", "polygon", "text", "tspan", "image", "foreignObject", "use", "defs", "mask", "clipPath", "linearGradient", "radialGradient", "stop", "pattern", "filter", "title", "desc", "symbol"]);

/* A box standing for a part of the screen: an empty layout element painted and sized by its classes, or styled with no class. */
const PLACEHOLDER_TAGS = /^(?:div|span|section|aside|main|header|nav|footer|figure)$/;
function isPlaceholder(tag) {
  if (!PLACEHOLDER_TAGS.test(tag.name) || !tag.empty) return false;
  const classes = tag.attrs.find((one) => one.name === "class")?.value ?? "";
  const style = tag.attrs.some((one) => one.name === "style");
  if (/(?:^|\s)(?:h|w|size)-(?:px|0\.5|1|1\.5|2|2\.5|3)(?=\s|$)/.test(classes)) return false;
  return (/\bbg-/.test(classes) && /\b(?:h|w|size|min-h|min-w|aspect)-/.test(classes)) || (style && !classes);
}

/** The first of `names` the project can load (its own compiler), or null when none is installed: the text checks still run. */
export function projectModule(root, names) {
  const load = createRequire(path.join(root, "package.json"));
  for (const name of names) {
    try {
      return load(name);
    } catch {
      /* The next name, or none. */
    }
  }
  return null;
}

/**
 * The option check of a stack whose options are markup components (Vue, Svelte, Angular), by the .tsx check's rules: the file
 * compiles (the stack's own compiler, when the project has it); every import resolves; every component used is imported; no raw
 * control or element given a control's role or press handler where the product has a part (a `design-canvas:bespoke <why>`
 * comment keeps one, the one on its line or the next line of code, never one inside `v-for`, `{#each}` or `@for`); whatever
 * bespoke lines it has, no look of its own (a `<style>` block or Angular `styles`, a style that positions or paints, a class the
 * product's code never uses, a picture carried as data, a drawn `<svg>`, a stylesheet imported from the exploration folder); `option` with `label` and `note` (and `pros`,
 * `cons` when the question asks for notes) as plain text; `states` with exactly the map's states; `page` as `true` or an address,
 * never inside a screen; nothing drawn around an in-screen option. New copy is every word the product does not have.
 *
 * `stack` gives `split(text, file, root)` -> `{ markup: [{ code, at }], module: { code, at } | null, scripts: [{ code, at }],
 * problems: [{ at, line }] }`, `expression(text)`, `tagCheck(tag, known)` (a sentence, or null), `listed(text)` ->
 * `[{ name, at }]` (components a decorator lists), `compile(text, file, root)` -> `[{ line, message }]`, and `exportsWhere`.
 * Returns `{ problems, newCopy, states, fields, page }`, each problem `<file>:<line>: <why>`.
 */
export function markupLint(stack) {
  return (file, ctx) => {
    const { root, question = { states: [] }, text, words = "", shared = false, inScreen = false } = ctx;
    const where = posix(path.relative(root, file));
    const problems = [];
    const newCopy = [];
    const say = (offset, line) => problems.push(`${where}:${lineAt(text, offset)}: ${line}`);
    for (const one of stack.compile?.(text, file, root) ?? []) problems.push(`${where}:${one.line ?? 1}: does not compile: ${one.message}`);
    const parts = stack.split(text, file, root);
    for (const one of parts.problems ?? []) say(one.at, one.line);
    /* Raw controls, judged once every one is found: a bespoke line excuses one of them, never the file. */
    const raws = [];
    const known = new Set();
    for (const script of parts.scripts) {
      for (const one of scriptImports(script.code, script.at)) {
        const broken = importProblem(one.spec, file, root, one.typeOnly);
        if (broken) say(one.at, broken);
        for (const name of one.names) known.add(name);
      }
      for (const name of definedNames(script.code)) known.add(name);
    }
    /* The look an option may not bring of its own, whatever bespoke lines it has. */
    const OWN = "build the look in the product's own code";
    const vocabulary = productClasses(root);
    /* A component's own stylesheet: a `<style>` block of a .vue or .svelte file, an Angular component's `styles` or `styleUrls`. */
    for (const block of sfcBlocks(text, ["style"])) say(block.start, `a <style> block of its own: an option draws with the product's own styles, so it brings none: ${OWN}`);
    for (const hit of text.matchAll(/@Component\s*\(\s*\{[\s\S]*?\b(styles|styleUrls?)\s*:/g))
      say(hit.index + hit[0].length - hit[1].length - 1, `styles of its own (${hit[1]}: ...): an option draws with the product's own styles, so it brings none: ${OWN}`);
    /* The strings a bound expression holds, as a class list or an address is written in it, and the names an object of it keys. */
    const quoted = (raw) => [...String(raw ?? "").matchAll(/(["'`])((?:(?!\1)[^\\]|\\.)*)\1/g)].map((hit) => hit[2]);
    const keys = (raw) => [...String(raw ?? "").matchAll(/(?:^|[{,]\s*)["']?([A-Za-z-]+)["']?\s*:/g)].map((hit) => hit[1]);
    for (const block of parts.markup) {
      const { tags, texts } = scanMarkup(block.code, block.at, stack.expression);
      for (const tag of tags) {
        const attrs = Object.fromEntries(tag.attrs.map((one) => [one.written ?? one.name, one.value]));
        const drawn = handDrawnControl(tag.name, { ...attrs, ...(attrs.role === undefined && tag.attrs.find((one) => one.name === "role") ? { role: tag.attrs.find((one) => one.name === "role").value } : {}) });
        if (RAW_TAGS.has(tag.name)) raws.push({ at: tag.at, name: tag.name, line: lineAt(text, tag.at), many: tag.many });
        else if (drawn) raws.push({ at: tag.at, name: tag.name, drawn, line: lineAt(text, tag.at), many: tag.many });
        const missing = stack.tagCheck?.(tag, known);
        if (missing) say(tag.at, missing);
        for (const attr of tag.attrs)
          if (READ_ATTRIBUTES.has(attr.name) && typeof attr.value === "string" && /\p{L}/u.test(attr.value) && !words.includes(squeeze(decode(attr.value)))) newCopy.push(decode(attr.value));
        if (inScreen && isPlaceholder(tag)) say(tag.at, "an empty box standing for a part of the screen: the real screen is drawn around this option, so draw only what the option changes");
        if (tag.name === "style" || (tag.name === "link" && /stylesheet/i.test(String(attrs.rel ?? ""))))
          say(tag.at, `a <${tag.name}> element of its own: an option draws with the product's own styles, so it brings none: ${OWN}`);
        /* Inline styles that place a layer or paint it: `style="..."`, `:style`, `[style]`, `[ngStyle]`, Svelte's `style:color`. */
        const painted = [];
        for (const attr of tag.attrs) {
          const written = attr.written ?? attr.name;
          if (written === "style" && typeof attr.value === "string") painted.push(...cssPropertyNames(attr.value));
          else if (/^(?::style|v-bind:style|\[style\]|\[ngStyle\]|style)$/.test(written)) painted.push(...keys(attr.raw?.replace(/^["'{]|["'}]$/g, "")), ...quoted(attr.raw).flatMap(cssPropertyNames));
          else if (/^style:/.test(written)) painted.push(written.slice(6));
          else if (/^\[style\./.test(written)) painted.push(written.slice(7).replace(/\]$/, "").split(".")[0]);
        }
        const paints = [...new Set(placesOrPaints(painted))];
        if (paints.length > 0) say(tag.at, `a style that positions or paints (${tag.attrs.find((one) => (one.written ?? one.name) === "style" && typeof one.value === "string")?.value ?? paints.join(", ")}): colors and placement come from the product's own parts and classes: ${OWN}`);
        /* Classes the product does not have. */
        const classes = [];
        for (const attr of tag.attrs) {
          const written = attr.written ?? attr.name;
          if ((written === "class" || written === "className") && typeof attr.value === "string") classes.push(...attr.value.split(/\s+/));
          else if (/^(?::class|v-bind:class|\[class\]|\[ngClass\]|class)$/.test(written)) classes.push(...quoted(attr.raw).flatMap((one) => one.split(/\s+/)), ...keys(attr.raw?.replace(/^["']|["']$/g, "")).filter((one) => !/^[A-Z]/.test(one)));
          else if (/^class:/.test(written)) classes.push(written.slice(6));
          else if (/^\[class\./.test(written)) classes.push(written.slice(7).replace(/\]$/, ""));
        }
        for (const name of unknownClasses(classes.filter(Boolean), vocabulary)) say(tag.at, `uses the class "${name}", which the product's code never uses: ${OWN}`);
        /* A picture carried as data, and a drawn svg. */
        if (tag.attrs.some((one) => ["src", "srcset", "href", "xlink:href"].includes(one.name) && (isDataPicture(one.value) || quoted(one.raw).some(isDataPicture))))
          say(tag.at, "a picture carried as data in the option: a picture standing in for the screen is a drawing, so build it with the product's own parts");
        if (tag.name === "svg") {
          /* Its drawing: the svg elements that follow it. */
          const inside = [];
          for (const next of tags.slice(tags.indexOf(tag) + 1)) {
            if (!SVG_PARTS.has(next.name)) break;
            inside.push(next.name);
          }
          if (drawnSvg(attrs, inside)) say(tag.at, "a drawn <svg> picture standing in for UI: draw it with the product's own parts and icons");
        }
      }
      for (const one of texts) if (/\p{L}/u.test(one.text) && !words.includes(squeeze(one.text))) newCopy.push(one.text);
    }
    /* A bespoke line excuses one raw control: the one on its line or the next line of code, in this file, never one of a list. */
    const lang = /\.(?:vue|svelte|html)$/.test(file) ? "markup" : "code";
    const excused = excusedUses(text, raws, { lang });
    const marks = bespokeMarks(text, { lang });
    for (const one of raws) {
      if (excused.has(one)) continue;
      const what = one.drawn ? `a hand-drawn control (${one.drawn})` : `a raw <${one.name}>`;
      if (one.many && marks.some((mark) => mark.reach.includes(one.line)))
        say(one.at, `${what} drawn by a list, once per item: a bespoke line keeps one control, never a list of them, so use the product's own part`);
      else say(one.at, `${what}: the product draws this job with its own part, so use that part (components.mjs find "${one.drawn ? "button" : one.name}"), or say why this one is one of a kind (design-canvas:bespoke <why>)`);
    }
    for (const one of stack.listed?.(text) ?? []) if (!known.has(one.name)) say(one.at, `${one.name} is not imported from anywhere`);
    if (inScreen && shared)
      say(0, "draws a page around the options, but this question's options are built inside the real screen (the map's slot), which is already around them: delete this file");
    if (shared) return { problems, newCopy: [...new Set(newCopy)], states: [], fields: {} };

    const exported = parts.module ? moduleExports(parts.module.code, parts.module.at) : {};
    const fields = {};
    const inWhere = stack.exportsWhere ? ` (in ${stack.exportsWhere})` : "";
    if (!exported.option?.object) say(exported.option?.at ?? 0, `exports no \`option\` object ({ label, note })${inWhere}`);
    else {
      for (const [key, value] of Object.entries(exported.option.fields)) if (typeof value === "string") fields[key] = value;
      for (const key of question.notes ? ["label", "note", "pros", "cons"] : ["label", "note"])
        if (typeof fields[key] !== "string") say(exported.option.at, `\`option\` has no "${key}" written as plain text`);
    }
    const rendered = exported.states?.ids ?? [];
    if (!exported.states) say(0, `exports no \`states\` list, one id per state of the question map this option draws${inWhere}`);
    else if (exported.states.ids === null) say(exported.states.at, "`states` is not a list of state ids written as plain text");
    const named = (question.states ?? []).map((one) => one.id);
    const required = question.options === 1 || question.allStates === true ? named : named.slice(0, 1);
    for (const id of required)
      if (exported.states && !rendered.includes(id))
        say(exported.states.at, required.length === 1 ? `renders no "${id}", the main state every option is drawn in first` : `renders no "${id}", a state the question map names`);
    for (const id of rendered) if (!named.includes(id)) say(exported.states.at, `renders "${id}", which the question map does not name: add it to the map or take it out`);
    let page = false;
    if (exported.page) {
      const value = exported.page.value;
      if (value === true) page = true;
      else if (typeof value === "string" && /^\/[^?#\s]*$/.test(value)) page = value;
      else if (typeof value === "string") say(exported.page.at, `\`page\` is "${value}": an app address like "/tasks", with no query`);
      else say(exported.page.at, "`page` is `true` or the address of the page the option stands for, written as plain text");
      if (inScreen)
        say(exported.page.at, "this question's options are built inside the real screen (the map's slot), never on a page of their own: take `page` out; a page of its own only when the reviewer asks for one (\"standalone\": true in the map)");
    }
    return { problems, newCopy: [...new Set(newCopy)], states: rendered, fields, page };
  };
}

/** The top-level blocks of a single-file component whose tag is one of `names`: `[{ tag, attrs, code, at }]`, `at` where `code` starts. */
export function sfcBlocks(text, names) {
  const blocks = [];
  for (const match of text.matchAll(new RegExp(`<(${names.join("|")})(\\s[^>]*)?>([\\s\\S]*?)</\\1\\s*>`, "g")))
    blocks.push({ tag: match[1], attrs: match[2] ?? "", code: match[3], at: match.index + match[0].indexOf(">") + 1, start: match.index, end: match.index + match[0].length });
  return blocks;
}

/** Markup with the given blocks blanked out, offsets kept (Svelte's markup is the file without its scripts and styles). */
export const without = (text, blocks) => blocks.reduce((all, one) => `${all.slice(0, one.start)}${" ".repeat(one.end - one.start)}${all.slice(one.end)}`, text);

/* ------------------------------------------------------------------ the specimen sets (Vue, Svelte, Angular) */

/* The capture's columns (system-generate.mjs `STATES`), by id. */
const COLUMNS = {
  default: { id: "default", label: "Default" },
  hover: { id: "hover", label: "Hover", force: "hover" },
  focus: { id: "focus", label: "Focus", force: "focus" },
  disabled: { id: "disabled", label: "Disabled" },
  busy: { id: "busy", label: "Busy" },
};
const BUSY_PROPS = ["busy", "loading", "isLoading", "pending", "isPending"];

/**
 * The specimen sets of a stack whose parts are not React components, as text: the sets the app draws again (a variant marked
 * `replay`), each variant drawn by `stack.draw({ part, props, children, icon })` in the stack's own form (null leaves the variant
 * to its cut). `stack` is `{ head: [lines], importPart(set, n, spec), type?, draw }`; parts are imported from their `source`,
 * relative to design-canvas/generated/. Props a column sets (disabled, busy) come from the column, never the recorded variant.
 */
export function specimenText(stack, sets, { root, canvasDir }) {
  const drawnSets = sets.filter((set) => set.variants.some((one) => one.replay));
  const generated = path.join(canvasDir, "generated", "system");
  const lines = [
    "// @ts-nocheck",
    "/* Written by design-canvas's system-generate.mjs from what the screens handed each part. Not edited by hand: a set that needs",
    "   more goes in the project's own system file under the same id, which wins. */",
    ...stack.head,
  ];
  drawnSets.forEach((set, at) => lines.push(stack.importPart(set, at, importFrom(generated, path.join(root, set.source)))));
  const icons = new Map();
  for (const set of drawnSets)
    for (const [name, from] of Object.entries(set.icons ?? {}))
      if (!icons.has(name)) {
        icons.set(name, `Icon${icons.size}`);
        lines.push(`import { ${name} as ${icons.get(name)} } from ${JSON.stringify(from)};`);
      }
  const value = (one) => (one && typeof one === "object" && !Array.isArray(one) && one.$c ? (icons.get(one.$c) ?? "undefined") : JSON.stringify(one));
  lines.push("", `export const GENERATED${stack.type ? `: ${stack.type}` : ""} = {`, "  sets: [");
  drawnSets.forEach((set, at) => {
    const state = [set.columns.includes("disabled") ? 'column === "disabled" ? { disabled: true }' : null, set.busy ? `column === "busy" ? { ${JSON.stringify(set.busy)}: true }` : null].filter(Boolean);
    lines.push("    {", `      id: ${JSON.stringify(set.id)},`, `      name: ${JSON.stringify(set.name)},`, `      group: ${JSON.stringify(set.group)},`, `      source: ${JSON.stringify(set.source)},`);
    lines.push("      blocks: [", "        {", '          id: "variants",', '          title: "Variants",');
    lines.push(`          rows: ${JSON.stringify(set.variants.map((one) => ({ id: one.id, label: one.label, screens: one.screens.length })))},`);
    lines.push(`          columns: ${JSON.stringify(set.columns.map((id) => COLUMNS[id] ?? { id, label: id }))},`);
    lines.push("          render: (row, column) => {", `            const state = ${state.length > 0 ? `${state.join(" : ")} : {}` : "{}"};`, "            switch (row) {");
    for (const one of set.variants.filter((variant) => variant.replay)) {
      const props = Object.entries(one.props ?? {})
        .filter(([key]) => key !== "disabled" && key !== "autoFocus" && !BUSY_PROPS.includes(key))
        .map(([key, given]) => `${JSON.stringify(key)}: ${value(given)}`);
      const drawn = stack.draw({ part: `Part${at}`, props: `{ ${props.join(", ")} }`, children: one.children ?? [], icon: (name) => icons.get(name) });
      if (drawn === null) continue;
      lines.push(`              case ${JSON.stringify(one.id)}:`, `                return ${drawn};`);
    }
    lines.push("              default:", "                return null;", "            }", "          },", "        },", "      ],", "    },");
  });
  lines.push("  ],", "};");
  return `${lines.join("\n")}\n`;
}

/* ------------------------------------------------------------------ the component index */

/** The project file an import specifier lands on (relative, `@/` and `$lib/` for src), or null for a package. */
function landsOn(root, from, spec, files) {
  const base = spec.startsWith(".")
    ? path.posix.join(path.posix.dirname(from), spec)
    : spec.startsWith("@/")
      ? `${from.slice(0, from.indexOf("src/") + 4)}${spec.slice(2)}`
      : spec.startsWith("$lib/")
        ? `${from.slice(0, from.indexOf("src/") + 4)}lib/${spec.slice(5)}`
        : null;
  if (base === null) return null;
  return [base, `${base}.ts`, `${base}.js`, `${base}/index.ts`, `${base}/index.js`].find((one) => files.has(one)) ?? null;
}

/**
 * The parts of a Vue, Svelte or Angular app for the component index (`sourceIndex`, components.mjs): one entry per component
 * file, named as the stack's owner reader names what it finds on a page (`name(file, text)`), with `aliases` (`aliases(text)`,
 * Angular's selector tag) and the files that import it. `parts` is `{ exts, isPart(file, text), name, aliases? }`. Props are
 * left out: the readers hand variants over from the page, or the stack has none to hand (Svelte).
 */
export function partsIndex(root, ctx, parts) {
  const app = ctx?.appDir && ctx.appDir !== "." ? `${posix(ctx.appDir)}/` : "";
  const files = filesUnder(root, `${app}src`, [...parts.exts, ".ts", ".js", ".mjs", ".html"]).filter((file) => !/\.(test|spec)\.[^/]+$/.test(file));
  const known = new Set(files);
  const texts = new Map(files.map((file) => [file, readSource(root, file)]));
  const importedBy = new Map();
  for (const [file, text] of texts)
    for (const match of text.matchAll(/(?:\bfrom\s+|\bimport\s+)["']([^"']+)["']/g)) {
      const target = landsOn(root, file, match[1], known);
      if (!target || target === file) continue;
      if (!importedBy.has(target)) importedBy.set(target, new Set());
      importedBy.get(target).add(file);
    }
  const components = {};
  for (const [file, text] of texts) {
    if (!parts.isPart(file, text)) continue;
    const name = parts.name(file, text);
    if (!name) continue;
    const users = [...(importedBy.get(file) ?? [])].sort();
    const aliases = parts.aliases?.(text) ?? [];
    components[file] = { exports: [name], ...(aliases.length ? { aliases } : {}), importers: users.length, importedBy: users, props: {} };
  }
  const folders = [...new Set(files.map((file) => path.posix.dirname(file)))].sort();
  return { components, files, folders };
}

/** A file's base name without its extension: what Svelte's reader and Vue's (`__name`) name a component by. */
export const baseName = (file, ext) => path.posix.basename(file, ext);

/* ------------------------------------------------------------------ install plan */

/** The port a dev script names (`-p`, `--port`, `PORT=`), as the installer reads it, or null. */
const scriptPort = (script) => /(?:^|\s)(?:-p|--port)(?:\s+|=)(\d{2,5})\b/.exec(script)?.[1] ?? /\bPORT=(\d{2,5})\b/.exec(script)?.[1] ?? null;

/** The dev server's port from the bundler's own config, else its default; null when the stack names none. */
function devPort(root, ctx) {
  const app = path.join(root, appOf(ctx));
  if (ctx.stack?.bundler === "vite") {
    for (const name of ["vite.config.ts", "vite.config.js", "vite.config.mjs", "vite.config.mts"]) {
      const text = readText(path.join(app, name));
      const port = text && /\bserver\s*:\s*\{[^}]*?\bport\s*:\s*(\d{2,5})/s.exec(text)?.[1];
      if (port) return port;
    }
    return "5173";
  }
  if (ctx.stack?.bundler === "angular") {
    try {
      const config = JSON.parse(readText(path.join(app, "angular.json")) ?? "{}");
      for (const one of Object.values(config.projects ?? {})) {
        const port = (one?.architect ?? one?.targets)?.serve?.options?.port;
        if (Number.isInteger(port)) return String(port);
      }
    } catch {
      /* Not readable: the default. */
    }
    return "4200";
  }
  return null;
}

/** The settings of a new canvas: the dev server's address, unless the dev script names its port (the installer reads that one). */
function newSettings(root, ctx) {
  if (!ctx.fresh) return {};
  let dev = "";
  try {
    dev = String(JSON.parse(readText(path.join(root, "package.json")) ?? "{}")?.scripts?.dev ?? "");
  } catch {
    dev = "";
  }
  if (scriptPort(dev)) return {};
  const port = devPort(root, ctx);
  return port ? { appUrl: `http://localhost:${port}` } : {};
}

/**
 * A framework adapter from its stack's description:
 *
 *   label, kind       how lines name the stack
 *   option            the option record (left out: today's `.tsx`)
 *   slot              { file, stub, importLine(spec), imports(spec), open(name), close(name, { outermost }) }
 *   page              the page slot: { file, stub, open, closeInside, closeOutermost?, importLine(spec), importInto?(file),
 *                     addImport(text, line), has(text), hasImport(text), importTodo(line) }
 *   outlet            { exts, line, words }: the router outlet on a line of its own
 *   stubs({ explore, specimen, ctx })   the files the stack compiles once an exploration or a set exists
 *   routes(root, ctx)  the app's routes, `[{ route, file }]`
 *   kit(ctx)          the core files the app compiles
 *   extraFiles(ctx)   files every install writes (React on Vite: the states guard)
 *   todo({ needs })   lines for the agent beside the plan's own
 *   lintOption        the option check (`markupLint`), specimenSource the specimen sets (`specimenText`): Vue, Svelte, Angular
 *   parts             the component index's reading of the stack's files (`partsIndex`); React has none: the TSX walk reads it
 */
export function frameworkAdapter(spec) {
  return {
    ...(spec.option ? { option: spec.option } : {}),
    ...(spec.parts ? { sourceIndex: (root, ctx) => partsIndex(root, ctx, spec.parts) } : {}),
    ...(spec.lintOption ? { lintOption: spec.lintOption } : {}),
    ...(spec.specimenSource ? { specimenSource: spec.specimenSource } : {}),
    slotForm(name, { from = "", outermost = false } = {}) {
      const target = `design-canvas/project/${spec.slot.file}`;
      const imported = from ? importFrom(from, target) : `<path to>/${target}`;
      return { imports: spec.slot.imports(imported), open: spec.slot.open(name), close: spec.slot.close(name, { outermost }) };
    },
    routeFiles(root) {
      return routeList(spec.routes(root, platformRecordOf(root)));
    },
    installPlan(ctx) {
      const root = ctx.root;
      const files = [{ path: "design-canvas/project/states.js", from: "stubs/web/project-states.starter.js", overwrite: false }, ...(spec.extraFiles?.(ctx) ?? [])];
      const localLines = [];
      const todo = [...(spec.todo?.(ctx) ?? [])];
      const wanted = spec.stubs({ explore: Boolean(ctx.needs?.explore), specimen: Boolean(ctx.needs?.specimen), ctx });
      files.push(...wanted.files);
      if (wanted.pageSlot) {
        const page = pageSlotPlan(root, ctx, spec);
        localLines.push(...page.localLines);
        todo.push(...page.todo);
      }
      return { files, localLines, todo, settings: newSettings(root, ctx), kit: spec.kit(ctx) };
    },
  };
}

/* The detection record a route reader needs: its app folder, the workspace of a monorepo. */
const platformRecordOf = (root) => platformOf(root) ?? { appDir: "." };

/* ------------------------------------------------------------------ React */

const REACT_KIT = ["types.ts", "system.ts"];
/* The guard line of the states starter, as Next compiles it, and the one a Vite build compiles instead. */
export const NEXT_GUARD = 'return process.env.NODE_ENV !== "production" || process.env.NEXT_PUBLIC_CANVAS_PINS === "1";';
export const VITE_GUARD =
  'const env = (import.meta as unknown as { env: { DEV?: boolean; MODE?: string; VITE_CANVAS_PINS?: string } }).env;\n' +
  '    return Boolean(env.DEV) || env.MODE === "development" || env.VITE_CANVAS_PINS === "1";';

/**
 * The states starter for a React app on Vite: the Next starter with its guard line swapped for Vite's, which reads `import.meta.env`
 * (Vite replaces `process.env.NODE_ENV` alone, and a production build has no `process`). Written while design-canvas/project/states.ts
 * is missing or is either starter untouched; the project's own states are never overwritten.
 */
function viteStates(ctx) {
  if (ctx.stack?.bundler !== "vite") return [];
  const starter = readText(path.join(ctx.skill, "stubs", "project-states.starter.ts"));
  if (!starter || !starter.includes(NEXT_GUARD)) return [];
  /* The code's line, the last one: the starter's comment above it quotes the same line. */
  const at = starter.lastIndexOf(NEXT_GUARD);
  const text = `${starter.slice(0, at)}${VITE_GUARD}${starter.slice(at + NEXT_GUARD.length)}`;
  const have = readText(path.join(ctx.root, "design-canvas", "project", "states.ts"));
  return [{ path: "design-canvas/project/states.ts", text, overwrite: have === null || have === starter || have === text }];
}

/**
 * The slot inside a screen. A React app outside Next keeps the runtime's states.js beside states.ts and its bundler resolves ".js"
 * first, so there the slot imports states.ts by its extension, as the page slot does.
 */
function slotStub(ctx) {
  const from = "stubs/project-canvas-slot.tsx";
  if (ctx?.stack?.bundler !== "vite") return { path: "design-canvas/project/canvas-slot.tsx", from };
  const text = readText(path.join(ctx.skill, from));
  if (!text || !/from "\.\/states";/.test(text)) return { path: "design-canvas/project/canvas-slot.tsx", from };
  return { path: "design-canvas/project/canvas-slot.tsx", text: text.replace(/from "\.\/states";/, 'from "./states.ts";') };
}

const REACT_ROUTERS = /react-router|react-router-dom|@tanstack\/react-router|wouter/;

export const REACT = {
  kind: "react",
  label: "React",
  slot: {
    file: "canvas-slot.tsx",
    imports: (spec) => [`import { CanvasSlot } from ${JSON.stringify(spec.replace(/\.tsx$/, ""))}; // ${LOCAL}`],
    open: (name) => jsxSlotForm(name).open,
    close: (name, { outermost }) => jsxSlotForm(name, { outermost }).close,
  },
  page: {
    file: "canvas-page.tsx",
    open: `<CanvasPage>{/* ${LOCAL} */}`,
    closeInside: `</CanvasPage>{/* ${LOCAL} */}`,
    closeOutermost: `</CanvasPage> // ${LOCAL}`,
    importLine: (spec) => `import { CanvasPage } from ${JSON.stringify(spec.replace(/\.tsx$/, ""))}; // ${LOCAL}`,
    addImport: (text, line) => insertAfter(text, afterImports(text.split("\n")), [line]),
    has: (text) => /<CanvasPage>\{\/\* design-canvas:local \*\/\}/.test(text) && /canvas-page["'];?\s*\/\/ design-canvas:local/.test(text),
  },
  outlet: { exts: [".tsx", ".jsx"], line: /^\s*<Outlet\b[^>]*\/>\s*$/, words: "<Outlet />" },
  /* The page slot draws whole-page options and the Design System specimen, so either one brings it, with the option registry its
     page imports; the slot inside a screen comes with an exploration only. */
  stubs({ explore, specimen, ctx }) {
    if (!explore && !specimen) return { files: [], pageSlot: false };
    return {
      files: [
        ...(explore ? [slotStub(ctx)] : []),
        { path: "design-canvas/project/canvas-page.tsx", from: "stubs/web/canvas-page.tsx" },
        { path: "design-canvas/generated/explore.tsx", from: "stubs/generated-explore.starter.tsx", overwrite: false },
      ],
      pageSlot: true,
    };
  },
  routes(root, found) {
    const app = found.appDir && found.appDir !== "." ? `${posix(found.appDir)}/src` : "src";
    return [...declaredRoutes(root, app, [".tsx", ".jsx", ".ts", ".js"], REACT_ROUTERS, (text) => [...objectRoutes(text), ...jsxRoutes(text)])];
  },
  kit(ctx) {
    /* The specimen joins the kit once the core's file no longer imports Next's router (a Vite build cannot resolve it). */
    const specimen = readText(path.join(ctx.skill, "core", "system-specimen.tsx"));
    return specimen && !/from\s+["']next\//.test(specimen) ? [...REACT_KIT, "system-specimen.tsx"] : [...REACT_KIT];
  },
  extraFiles: viteStates,
};

export default frameworkAdapter(REACT);
