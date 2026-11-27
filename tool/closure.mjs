/**
 * design-canvas — the import walk, shared by everything that has to know which project files a screen is made of.
 *
 * `capture.mjs` uses it for a frame's stamp (what the picture was made from, so a changed-only run recaptures what moved and
 * nothing else); the component lookup and what a fix reaches use the same walk, so they never disagree about which files a frame
 * is made of.
 *
 * Every stamp on a manifest was computed by these rules, so changing one restamps every frame and marks every comment stale:
 *
 *   - `./` and `../` are relative to the importing file; a specifier that matches the project's tsconfig (or jsconfig) `paths`
 *     resolves where they say, against `baseUrl` when it is set; anything else is a package and is skipped, because
 *     `node_modules` cannot change without a lockfile change. A project with no `paths` gets `@/*` as the project root.
 *   - the extensions are tried in the order below, and then `index` files inside a folder;
 *   - a `.css` file is listed (editing it changes a picture) but never parsed;
 *   - a specifier that cannot be resolved is ignored, never guessed at. The failure mode has to be "recaptured something it
 *     did not need to", never "skipped something it should have taken".
 *
 * A project on another stack adds its own source extensions (`stackFacts`: the web stack's `sourceExts`, or a native platform's
 * language). They are tried after the ones below; a `.vue` or `.svelte` file's imports are walked like a module's; an Angular
 * component's `templateUrl` and `styleUrl(s)` files are listed; a plain app's page follows its `<script src>` and `<link href>`;
 * Swift, Kotlin and Dart files are listed when reached and not entered. Next has no extra extension and none of these rules
 * apply to it, so its stamps are computed exactly as before.
 *
 * Deliberately not done, because it would change stamps: side-effect imports (`import "./x"`), which the pattern below does not
 * match.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";

import { platformOf } from "./stack.mjs";

export const IMPORT_RE = /(?:import|export)[\s\S]*?from\s*["']([^"']+)["']|import\s*\(\s*["']([^"']+)["']\s*\)/g;
export const EXTENSIONS = [".tsx", ".ts", ".jsx", ".js", ".mjs", ".css"];

/* ------------------------------------------------------------------ the project's stack */

/**
 * The source language of each native platform beyond the web's module files, and the extension of an exploration's option file
 * there (PLAN 1.6). React Native writes both in TypeScript, so it keeps today's rules.
 */
const NATIVE = {
  "react-native": { sourceExts: [], optionExt: ".tsx" },
  ios: { sourceExts: [".swift"], optionExt: ".swift" },
  android: { sourceExts: [".kt"], optionExt: ".kt" },
  flutter: { sourceExts: [".dart"], optionExt: ".dart" },
};

/** Component files whose script imports are written like a module's, so the import pattern reads them whole. */
const COMPONENT_FILES = [".vue", ".svelte"];

const FACTS = new Map();
/**
 * What the walk and the guards need of the project's stack, once per root: `{ platform, kind, sourceExts, optionExt, served }`.
 * `sourceExts` are the extensions beyond `EXTENSIONS` (`stack.sourceExts` from `platformOf`, which settings may set, or the
 * native platform's language); `optionExt` is an option file's extension; `served` is the folder a plain app's absolute paths
 * start from. A Next project and a folder with no project in it answer `[]` and `.tsx`: today's rules. Never throws.
 */
export function stackFacts(root) {
  if (FACTS.has(root)) return FACTS.get(root);
  let found = null;
  try {
    found = platformOf(root);
  } catch {
    found = null;
  }
  const stack = found?.stack ?? null;
  const own = stack ? { sourceExts: stack.sourceExts, optionExt: stack.optionExt } : (NATIVE[found?.platform] ?? NATIVE["react-native"]);
  const facts = {
    platform: found?.platform ?? null,
    kind: stack?.kind ?? null,
    sourceExts: Array.isArray(own.sourceExts) ? own.sourceExts.filter((one) => typeof one === "string" && /^\.[\w.]+$/.test(one) && !EXTENSIONS.includes(one)) : [],
    optionExt: typeof own.optionExt === "string" ? own.optionExt : ".tsx",
    served: stack?.kind === "plain" ? (typeof stack.build?.static === "string" ? stack.build.static : ".") : null,
  };
  FACTS.set(root, facts);
  return facts;
}

/** The extension of `file` among the project's extra ones (the longest that matches, so `.component.html` wins over `.html`), or null. */
const extraOf = (file, facts) => facts.sourceExts.filter((ext) => file.endsWith(ext)).sort((a, b) => b.length - a.length)[0] ?? null;

/** Does the walk read this file's imports? Today's module files, and on a Vue or Svelte project its component files. */
export function readsImports(file, root) {
  if (/\.(tsx?|jsx?|mjs)$/.test(file)) return true;
  const facts = stackFacts(root);
  if (facts.sourceExts.length === 0) return false;
  const ext = extraOf(file, facts);
  return COMPONENT_FILES.includes(ext) || (ext === ".html" && facts.kind === "plain");
}

/** An address in a page or a component as a project file: none for another host, a data address or a template value. */
function addressedFile(address, fromFile, root, served) {
  const clean = String(address).trim().replace(/[?#].*$/, "");
  if (!clean || /^[a-z][a-z0-9+.-]*:/i.test(clean) || clean.startsWith("//") || /[{}$<>]/.test(clean)) return null;
  let decoded = clean;
  try {
    decoded = decodeURI(clean);
  } catch {
    /* Not percent-encoded as a URL would be: read it as written. */
  }
  const candidates = decoded.startsWith("/")
    ? [...new Set([served ?? ".", "."])].map((base) => path.join(root, base, decoded))
    : [path.resolve(path.dirname(fromFile), decoded)];
  for (const at of candidates) {
    const rel = path.relative(root, at);
    if (rel === "" || rel.startsWith("..") || path.isAbsolute(rel)) continue;
    try {
      if (statSync(at).isFile()) return at;
    } catch {
      /* Not there: the next candidate, or nothing. */
    }
  }
  return null;
}

const QUOTED = /"([^"\n]*)"|'([^'\n]*)'|`([^`$]*)`/g;
const ADDRESS = /(?:^|\s)(src|href)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/gi;

/**
 * The files `file` names other than by an import, absolute: a plain app's page, its `<script src>` and `<link href>` (an HTML
 * comment is no tag); an Angular component, its `templateUrl` and `styleUrl(s)`. Nothing on any other stack, Next included.
 */
export function otherReferences(file, text, root) {
  const facts = stackFacts(root);
  const out = [];
  if (facts.kind === "plain" && extraOf(file, facts) === ".html") {
    const src = String(text).replace(/<!--[\s\S]*?(?:-->|$)/g, " ");
    for (const tag of src.matchAll(/<(script|link)\b([^>]*)>/gi)) {
      const wanted = tag[1].toLowerCase() === "script" ? "src" : "href";
      for (const attr of tag[2].matchAll(ADDRESS)) {
        if (attr[1].toLowerCase() !== wanted) continue;
        const at = addressedFile(attr[2] ?? attr[3] ?? attr[4], file, root, facts.served);
        if (at) out.push(at);
      }
    }
  }
  if (facts.kind === "angular" && /\.ts$/.test(file)) {
    for (const match of String(text).matchAll(/\b(?:templateUrl|styleUrl)\s*:\s*(["'`])([^"'`\n]+)\1|\bstyleUrls\s*:\s*\[([^\]]*)\]/g)) {
      const names = match[2] !== undefined ? [match[2]] : [...match[3].matchAll(QUOTED)].map((one) => one[1] ?? one[2] ?? one[3]);
      for (const name of names) {
        const at = addressedFile(name.startsWith(".") || name.startsWith("/") ? name : `./${name}`, file, root, null);
        if (at) out.push(at);
      }
    }
  }
  return out;
}

/** A tsconfig's text as JSON: tsconfig allows comments and trailing commas. */
const parseJsonc = (text) =>
  JSON.parse(
    text
      .replace(/"(?:\\.|[^"\\])*"|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (match) => (match.startsWith('"') ? match : ""))
      .replace(/,(\s*[}\]])/g, "$1"),
  );

/**
 * The `paths` of one config file, following a relative `extends` chain, then its `references`: `{ paths, base }`, where `base` is
 * what the targets are relative to (`baseUrl` when set, else the folder of the file that declared `paths`), or null when none
 * declares them.
 */
function pathsOf(file, depth = 0) {
  let config;
  try {
    config = parseJsonc(readFileSync(file, "utf8"));
  } catch {
    return null;
  }
  const dir = path.dirname(file);
  const options = config?.compilerOptions ?? {};
  const parentFile = typeof config?.extends === "string" && config.extends.startsWith(".") ? path.resolve(dir, config.extends) : null;
  const parent = parentFile && depth < 8 ? pathsOf(existsSync(parentFile) ? parentFile : `${parentFile}.json`, depth + 1) : null;
  const baseUrl = typeof options.baseUrl === "string" ? path.resolve(dir, options.baseUrl) : null;
  if (options.paths && typeof options.paths === "object") return { paths: options.paths, base: baseUrl ?? dir };
  if (parent && baseUrl) return { paths: parent.paths, base: baseUrl };
  if (parent) return parent;
  /* A solution-style config (Vite's template) keeps `paths` in a file it lists under `references`: the first one that declares
     them counts. A reference names a config file or a folder holding a tsconfig.json. */
  if (depth >= 8) return null;
  for (const ref of Array.isArray(config?.references) ? config.references : []) {
    if (typeof ref?.path !== "string") continue;
    const at = path.resolve(dir, ref.path);
    const refFile = /\.json$/i.test(at) ? at : existsSync(path.join(at, "tsconfig.json")) ? path.join(at, "tsconfig.json") : `${at}.json`;
    const found = pathsOf(refFile, depth + 1);
    if (found) return found;
  }
  return null;
}

/**
 * The project's import aliases, longest prefix first: `{ prefix, suffix, star, targets }` per `paths` entry, each target an absolute
 * path with its `*` left in. Read from `tsconfig.json`, else `jsconfig.json`, at the project root, once per root. A project that
 * declares no `paths` gets `@/*` as the project root.
 */
const ALIASES = new Map();
export function aliasesOf(root) {
  if (ALIASES.has(root)) return ALIASES.get(root);
  const file = ["tsconfig.json", "jsconfig.json"].map((name) => path.join(root, name)).find((one) => existsSync(one));
  const found = (file && pathsOf(file)) || { paths: { "@/*": ["./*"] }, base: root };
  const aliases = Object.entries(found.paths)
    .filter(([, targets]) => Array.isArray(targets))
    .map(([pattern, targets]) => {
      const star = pattern.indexOf("*");
      return {
        prefix: star < 0 ? pattern : pattern.slice(0, star),
        suffix: star < 0 ? "" : pattern.slice(star + 1),
        star: star >= 0,
        targets: targets.filter((one) => typeof one === "string").map((one) => path.resolve(found.base, one)),
      };
    })
    .sort((a, b) => b.prefix.length - a.prefix.length);
  ALIASES.set(root, aliases);
  return aliases;
}

/** Every path a specifier may point at before any extension is tried, in the bundler's order. Empty for a package. */
function specifierBases(spec, fromFile, root) {
  if (spec.startsWith("./") || spec.startsWith("../")) return [path.resolve(path.dirname(fromFile), spec)];
  for (const alias of aliasesOf(root)) {
    const matches = alias.star
      ? spec.startsWith(alias.prefix) && spec.endsWith(alias.suffix) && spec.length >= alias.prefix.length + alias.suffix.length
      : spec === alias.prefix;
    if (!matches) continue;
    const middle = alias.star ? spec.slice(alias.prefix.length, spec.length - alias.suffix.length) : "";
    return alias.targets.map((target) => path.normalize(target.replace("*", middle)));
  }
  return [];
}

/** A tsconfig `include` or `exclude` pattern as a test of a project-relative path: `*`, `?` and `**`, a folder holding all below it. */
function tsPattern(pattern) {
  const clean = pattern.replace(/^\.\//, "").replace(/\/+$/, "");
  const body = clean
    .split("/")
    .map((part) => (part === "**" ? "\u0000" : part.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, "[^/]*").replace(/\?/g, "[^/]")))
    .join("/")
    .replace(/\u0000\//g, "(?:.*/)?")
    .replace(/\u0000/g, ".*");
  return new RegExp(`^${body}(?:/.*)?$`);
}

/**
 * Whether the project's tsconfig.json leaves a project-relative file out of its program (`exclude` matches it, or an `include`
 * list does not), following a relative `extends` for the lists it does not set. Such a file is not type-checked as the app's,
 * and importing it puts it back in the check. False for every file when there is no tsconfig.
 */
export function leftOutByTsconfig(root) {
  const lists = { include: null, exclude: null };
  let file = path.join(root, "tsconfig.json");
  for (let depth = 0; depth < 8 && file && existsSync(file); depth += 1) {
    let config;
    try {
      config = parseJsonc(readFileSync(file, "utf8"));
    } catch {
      break;
    }
    const dir = path.dirname(file);
    for (const key of ["include", "exclude"])
      if (!lists[key] && Array.isArray(config?.[key])) lists[key] = config[key].filter((one) => typeof one === "string").map((one) => tsPattern(path.relative(root, path.resolve(dir, one)).split(path.sep).join("/")));
    const next = typeof config?.extends === "string" && config.extends.startsWith(".") ? path.resolve(dir, config.extends) : null;
    file = next && !existsSync(next) && existsSync(`${next}.json`) ? `${next}.json` : next;
  }
  return (rel) => {
    const at = rel.split(path.sep).join("/");
    if (lists.exclude?.some((one) => one.test(at))) return true;
    return Boolean(lists.include) && !lists.include.some((one) => one.test(at));
  };
}

/** The path a project-relative specifier points at before any extension is tried (its first candidate), or null for a package. */
export const specifierBase = (spec, fromFile, root) => specifierBases(spec, fromFile, root)[0] ?? null;

/** The extensions a specifier is tried with, in order: `EXTENSIONS`, then the project's own (`stackFacts`). */
const extensionsOf = (root) => {
  const extra = stackFacts(root).sourceExts;
  return extra.length === 0 ? EXTENSIONS : [...EXTENSIONS, ...extra];
};

/** Resolve one specifier against the project, the way the bundler would. Null when it is a package or cannot be resolved. */
export function resolveSpecifier(spec, fromFile, root) {
  for (const base of specifierBases(spec, fromFile, root)) {
    if (existsSync(base) && !statSync(base).isDirectory()) return base;
    const extensions = extensionsOf(root);
    for (const ext of extensions) if (existsSync(base + ext)) return base + ext;
    for (const ext of extensions) if (existsSync(path.join(base, "index" + ext))) return path.join(base, "index" + ext);
  }
  return null;
}

/**
 * Every project file reachable from these entry files, entries included. Repo-relative, sorted. `stopAt` names files the walk
 * neither lists nor enters (a stamp counts the pins file per pin instead, `pin-stamp.mjs`).
 */
export function filesReachedFrom(entries, root, { stopAt = [] } = {}) {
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
    if (!/\.(tsx?|jsx?|mjs)$/.test(file) && !readsImports(file, root)) continue;
    let text;
    try {
      text = readFileSync(file, "utf8");
    } catch {
      continue;
    }
    for (const match of text.matchAll(IMPORT_RE)) {
      const spec = match[1] ?? match[2];
      if (!spec) continue;
      const next = resolveSpecifier(spec, file, root);
      if (next && !seen.has(next)) queue.push(next);
    }
    for (const next of otherReferences(file, text, root)) if (!seen.has(next)) queue.push(next);
  }
  return [...seen].filter((at) => !stopped.has(at)).map((at) => path.relative(root, at)).sort();
}

/* ------------------------------------------------------------------ the caches built from the walk (the registry, the index) */

/** Modification time of a file or folder in milliseconds, or null when it does not exist. */
export function mtimeOf(at) {
  try {
    return statSync(at).mtimeMs;
  } catch {
    return null;
  }
}

/** Does every recorded modification time (`{ <project-relative path>: <mtime> }`, one map or several) still hold? */
export const timesHold = (root, ...maps) =>
  maps.every((map) => map && typeof map === "object" && Object.entries(map).every(([rel, mtime]) => mtimeOf(path.join(root, rel)) === mtime));

/**
 * A JSON cache: the cached value when `fresh(cached)` says it still holds, otherwise `build()`, written back when it can be. A
 * cache that is missing or does not parse is built again, and one that cannot be written (a read-only checkout) is not an error.
 */
export async function cached(file, fresh, build) {
  try {
    const value = JSON.parse(readFileSync(file, "utf8"));
    if (fresh(value)) return value;
  } catch {
    /* No cache, or one that does not parse: build. */
  }
  const built = await build();
  try {
    mkdirSync(path.dirname(file), { recursive: true });
    /* Written whole, then moved in place: tools running at once (snap's canvases) never read half a cache. */
    const part = `${file}.${process.pid}.part`;
    writeFileSync(part, JSON.stringify(built));
    renameSync(part, file);
  } catch {
    /* Read-only checkout: fine, the next call builds again. */
  }
  return built;
}
