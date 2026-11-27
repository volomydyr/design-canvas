/**
 * design-canvas — the Dart reader: the widgets a Flutter app has under lib/, what each takes and who draws it, the raw controls,
 * the routes. The component index (`components.mjs`) takes it through the Flutter adapter's `sourceIndex`; the adapter's option
 * check and routes read single files with it.
 *
 *   dartIndex(root, ctx)  -> { components, raw, files, folders }   the adapter `sourceIndex` contract (components.mjs)
 *   readDart(text)        -> { src, code, classes, enums, imports }  one file, no project around it
 *   dartFiles(root)       -> { files, folders }   the app's own Dart files under lib/
 *   dartRoutes(root)      -> [{ route, file, dynamic }]   go_router paths and a Navigator's named routes
 *   packageOf(root)       -> { name, dependencies }   from pubspec.yaml
 *   topLevel(code), matchClose(code, open), stringAt(src, at), namedArgs(src, code, open, close)   the scanning pieces
 *
 * Parts: a public class extending a widget base (`StatelessWidget`, `StatefulWidget`, and the hooks and Riverpod bases built on
 * them) or, across files, another part. A class named as a whole surface (`TripsScreen`, `SettingsPage`, the app) is never one, nor
 * a private one (`_Row`, its file's own), a `State`, or anything in a generated file (`*.g.dart`, `*.freezed.dart`).
 *
 * Props: the constructor's parameters, each with the type its field declares (`this.variant` reads `final ButtonVariant variant`).
 * Variant props are those typed with an enum the project declares, valued by its cases (an enhanced enum's cases, never its
 * fields); `bool` parameters are switches. A StatefulWidget's body is its class and its `State<Name>` class together.
 *
 * Uses: every call `Name(...)` or `Name.named(...)`, `const` or not, outside comments, strings, declarations and member access
 * (`theme.Name(` is something else), and never inside the part's own class. Each site keeps its named arguments as written.
 *
 * Text is read with comments and string contents blanked, offsets kept (`codeOf` in raw-controls.mjs), so brackets are counted on
 * code alone and a string's words are read back from the same offsets. No Dart SDK is needed: the index is read inside a hook.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { codeOf, countRaw, rawTableFor } from "./raw-controls.mjs";

/** The widget bases a part extends, besides another part of the project. */
export const WIDGET_BASES = new Set([
  "StatelessWidget",
  "StatefulWidget",
  "HookWidget",
  "StatefulHookWidget",
  "ConsumerWidget",
  "ConsumerStatefulWidget",
  "HookConsumerWidget",
  "StatefulHookConsumerWidget",
  "AnimatedWidget",
  "ImplicitlyAnimatedWidget",
]);
/** A class named as a whole surface of the app, never a part. */
export const SCREEN_NAME = /(?:Screen|Page|Scene|Route|Router|Shell|Flow|Coordinator)$|^\w*App$|^(?:Root|Main|Home)$|^(?:Content|Root|Main|Home|App)View$/;
/** Files a tool writes: never the team's parts. */
const GENERATED = /\.(?:g|freezed|gr|mocks|config|gen)\.dart$|^generated_plugin_registrant\.dart$/;
/** Folders under lib/ never read. */
const SKIP = new Set(["generated", "l10n_generated", ".dart_tool", "build"]);

/* ------------------------------------------------------------------ scanning */

const OPENERS = { "(": ")", "[": "]", "{": "}" };

/** The index of the bracket closing the one at `open` in blanked code, or -1. */
export function matchClose(code, open) {
  const stack = [];
  for (let at = open; at < code.length; at += 1) {
    const c = code[at];
    if (OPENERS[c]) stack.push(OPENERS[c]);
    else if (c === ")" || c === "]" || c === "}") {
      if (stack.pop() !== c) return -1;
      if (stack.length === 0) return at;
    }
  }
  return -1;
}

/**
 * The top-level statements of blanked code (a file, or a class body's inside), as `{ start, end }` spans. A statement ends at a
 * `;` at its own depth; a declaration with a body and no initializer (a class, a function, an enum) ends at the `}` that closes
 * it. One with an `=` or `=>` at its own depth holds an expression, so a `}` inside it ends nothing until its `;`.
 */
export function topLevel(code, from = 0, to = code.length) {
  const spans = [];
  let start = -1;
  let depth = 0;
  let assigns = false;
  for (let at = from; at < to; at += 1) {
    const c = code[at];
    if (start === -1) {
      if (/\s/.test(c)) continue;
      start = at;
      assigns = false;
    }
    if (OPENERS[c]) depth += 1;
    else if (c === ")" || c === "]" || c === "}") {
      depth = Math.max(0, depth - 1);
      if (depth === 0 && c === "}" && !assigns) {
        spans.push({ start, end: at + 1 });
        start = -1;
      }
    } else if (depth === 0 && c === ";") {
      spans.push({ start, end: at + 1 });
      start = -1;
    } else if (depth === 0 && c === "=" && !"=!<>".includes(code[at - 1]) && code[at + 1] !== "=") assigns = true;
  }
  if (start !== -1 && code.slice(start, to).trim()) spans.push({ start, end: to });
  return spans;
}

/**
 * The string literal that starts at `at` in `src` (its quote, or an `r` before one): `{ value, end, plain }`. `plain` is false when
 * it interpolates (`$name`, `${...}`), whose words are not the ones written. Adjacent literals (`'a' 'b'`) are joined.
 */
export function stringAt(src, at) {
  let value = "";
  let plain = true;
  let i = at;
  let read = false;
  for (;;) {
    let raw = false;
    if (src[i] === "r" && (src[i + 1] === "'" || src[i + 1] === '"')) {
      raw = true;
      i += 1;
    }
    const q = src[i];
    if (q !== "'" && q !== '"') break;
    const quote = src.startsWith(q.repeat(3), i) ? q.repeat(3) : q;
    let j = i + quote.length;
    while (j < src.length && !src.startsWith(quote, j)) {
      if (!raw && src[j] === "\\") {
        const next = src[j + 1];
        value += { n: "\n", t: "\t", r: "\r", b: "\b", f: "\f", v: "\v", 0: "\0" }[next] ?? next ?? "";
        j += 2;
        continue;
      }
      if (!raw && src[j] === "$") plain = false;
      value += src[j];
      j += 1;
    }
    i = j + quote.length;
    read = true;
    let k = i;
    while (k < src.length && /\s/.test(src[k])) k += 1;
    if (src[k] === "'" || src[k] === '"' || (src[k] === "r" && (src[k + 1] === "'" || src[k + 1] === '"'))) i = k;
    else break;
  }
  return read ? { value, end: i, plain } : null;
}

/** The line `at` is on, from 1. */
export const lineAt = (src, at) => src.slice(0, at).split("\n").length;

/**
 * The arguments of a call whose parentheses are at `open` and `close`: `{ named: { name: { text, at } }, positional: [{ text, at }] }`,
 * each argument's text as written (trimmed) and where it starts.
 */
export function callArgs(src, code, open, close) {
  const named = {};
  const positional = [];
  let start = open + 1;
  let depth = 0;
  const take = (end) => {
    const piece = code.slice(start, end);
    const lead = piece.length - piece.trimStart().length;
    const at = start + lead;
    const text = src.slice(at, end).trim();
    if (text) {
      const label = /^([A-Za-z_]\w*)\s*:(?!:)/.exec(code.slice(at, end));
      if (label) {
        const valueAt = at + label[0].length;
        const rest = code.slice(valueAt, end);
        const skip = rest.length - rest.trimStart().length;
        named[label[1]] = { text: src.slice(valueAt + skip, end).trim(), at: valueAt + skip };
      } else positional.push({ text, at });
    }
    start = end + 1;
  };
  for (let at = open + 1; at < close; at += 1) {
    const c = code[at];
    if (OPENERS[c]) depth += 1;
    else if (c === ")" || c === "]" || c === "}") depth -= 1;
    else if (c === "," && depth === 0) take(at);
  }
  take(close);
  return { named, positional };
}

/* ------------------------------------------------------------------ one file */

const IDENT = "[A-Za-z_$][\\w$]*";
const ANNOTATIONS = String.raw`(?:@[\w.]+(?:\([^)]*\))?\s*)*`;
const CLASS_HEAD = new RegExp(
  `^${ANNOTATIONS}(?:(?:abstract|base|final|sealed|interface|mixin)\\s+)*class\\s+(${IDENT})\\s*(?:<[^{]*?>)?\\s*(?:extends\\s+(${IDENT}(?:\\.${IDENT})?)\\s*(?:<([^{]*?)>)?)?[^{]*\\{`,
);
const ENUM_HEAD = new RegExp(`^${ANNOTATIONS}enum\\s+(${IDENT})[^{]*\\{`);

/** The `///` comment right above a declaration that starts at `at` (annotations in between allowed), its first sentence. */
function docAbove(src, at) {
  const lines = src.slice(0, at).split("\n");
  lines.pop();
  const said = [];
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const one = lines[i].trim();
    if (one.startsWith("///")) said.unshift(one.replace(/^\/\/\/\s?/, ""));
    else if (one.startsWith("@") && said.length === 0) continue;
    else break;
  }
  const text = said.join(" ").trim();
  if (!text) return null;
  const sentence = /^[\s\S]*?[.!?](?=\s|$)/.exec(text);
  return (sentence ? sentence[0] : text).trim();
}

/** An enum's cases: the names before its first `;` (an enhanced enum's members follow it), each without its arguments. */
function enumCases(code, open, close) {
  const body = code.slice(open + 1, close);
  let depth = 0;
  let end = body.length;
  for (let at = 0; at < body.length; at += 1) {
    const c = body[at];
    if (OPENERS[c]) depth += 1;
    else if (c === ")" || c === "]" || c === "}") depth -= 1;
    else if (c === ";" && depth === 0) {
      end = at;
      break;
    }
  }
  const cases = [];
  let piece = "";
  depth = 0;
  for (const c of `${body.slice(0, end)},`) {
    if (OPENERS[c]) depth += 1;
    else if (c === ")" || c === "]" || c === "}") depth -= 1;
    if (c === "," && depth === 0) {
      const name = new RegExp(`^\\s*(?:@[\\w.]+(?:\\([^)]*\\))?\\s*)*(${IDENT})`).exec(piece)?.[1];
      if (name) cases.push(name);
      piece = "";
    } else piece += c;
  }
  return cases;
}

/** A class body's fields (`final Type name;`, `Type? name = ...;`), by name: their types. Static members are not fields. */
function fieldsOf(code, open, close) {
  const fields = {};
  for (const span of topLevel(code, open + 1, close)) {
    const text = code.slice(span.start, span.end).trim();
    if (/^(?:@[\w.]+\s*)*static\b/.test(text) || text.includes("=>") || !text.endsWith(";")) continue;
    const found = new RegExp(`^${ANNOTATIONS}(?:late\\s+)?(?:final|var|const)?\\s*([A-Za-z_][\\w.]*(?:<[^;=]*>)?\\??)\\s+(${IDENT})\\s*(?:=[\\s\\S]*)?;$`).exec(text);
    if (found && !["final", "var", "const", "late", "return"].includes(found[1])) fields[found[2]] = found[1].replace(/\s+/g, "");
  }
  return fields;
}

/**
 * A class's constructor parameters, from its first constructor (`const Name(`, `Name(`, `Name.named(`, `factory Name.x(`), each
 * `{ name, type, named, required, default }`. `key` and the other `super.` parameters the class only passes up are left out
 * unless a field of the class names them.
 */
function paramsOf(src, code, name, open, close, fields) {
  const head = new RegExp(`(?<![\\w$.])(?:const\\s+)?${name.replace(/\$/g, "\\$")}(?:\\.${IDENT})?\\s*\\(`, "g");
  head.lastIndex = open + 1;
  for (let found = head.exec(code); found && found.index < close; found = head.exec(code)) {
    /* A call of itself inside a method (`return Name(...)`, `x = Name(...)`) is no constructor. */
    if (/(?:\breturn|\bnew|[=(,:?]|=>)\s*$/.test(code.slice(Math.max(open + 1, found.index - 30), found.index))) continue;
    const paren = found.index + found[0].length - 1;
    const end = matchClose(code, paren);
    if (end < 0) return [];
    const params = [];
    let section = "positional";
    let start = paren + 1;
    let depth = 0;
    const take = (stop) => {
      const text = src.slice(start, stop).trim();
      start = stop + 1;
      if (!text) return;
      const one = new RegExp(`^(?:@[\\w.]+\\s*)*(required\\s+)?(?:(this|super)\\.(${IDENT})|(?:([A-Za-z_][\\w.]*(?:<[^=]*>)?\\??)\\s+)?(${IDENT}))\\s*(?:=\\s*([\\s\\S]+))?$`).exec(text);
      if (!one) return;
      const own = one[3] ?? one[5];
      if (one[2] === "super" && !fields[own]) return;
      const type = one[4] ?? fields[own] ?? null;
      params.push({
        name: own,
        type: type ? type.replace(/\s+/g, "") : null,
        named: section === "named",
        required: section === "positional" || (section === "named" && Boolean(one[1])),
        default: one[6]?.trim() ?? null,
      });
    };
    for (let at = paren + 1; at < end; at += 1) {
      const c = code[at];
      if (depth === 0 && section === "positional" && (c === "{" || c === "[")) {
        take(at);
        section = c === "{" ? "named" : "optional";
        start = at + 1;
      } else if (depth === 0 && section !== "positional" && (c === "}" || c === "]")) take(at);
      else if (OPENERS[c]) depth += 1;
      else if (c === ")" || c === "]" || c === "}") depth -= 1;
      else if (c === "," && depth === 0) take(at);
    }
    take(end);
    return params;
  }
  return [];
}

/**
 * One Dart file, read: `src` and `code` (blanked), its classes (`{ name, base, typeArgs, at, open, close, line, doc }`, the body
 * between `open` and `close`), its enums (name -> cases) and its imports and exports (`{ spec, at, line, kind }`).
 */
export function readDart(text) {
  const src = String(text ?? "");
  const code = codeOf(src);
  const classes = [];
  const enums = {};
  const imports = [];
  for (const span of topLevel(code)) {
    const piece = code.slice(span.start, span.end);
    const directive = /^(import|export|part)\s+(?=['"])/.exec(piece);
    if (directive) {
      const literal = stringAt(src, span.start + directive[0].length);
      if (literal) imports.push({ spec: literal.value, at: span.start, line: lineAt(src, span.start), kind: directive[1] });
      continue;
    }
    const cls = CLASS_HEAD.exec(piece);
    if (cls) {
      const open = span.start + cls[0].length - 1;
      const close = matchClose(code, open);
      if (close < 0) continue;
      const nameAt = span.start + piece.indexOf(cls[1], piece.indexOf("class"));
      classes.push({ name: cls[1], base: cls[2] ?? null, typeArgs: cls[3]?.trim() ?? null, at: span.start, open, close, line: lineAt(src, nameAt), doc: docAbove(src, span.start) });
      continue;
    }
    const en = ENUM_HEAD.exec(piece);
    if (en) {
      const open = span.start + en[0].length - 1;
      const close = matchClose(code, open);
      if (close > 0) enums[en[1]] = enumCases(code, open, close);
    }
  }
  return { src, code, classes, enums, imports };
}

/* ------------------------------------------------------------------ the project */

/** The app's own Dart files under lib/ and the folders walked, as project paths; generated files are never read. */
export function dartFiles(root, { skip = null } = {}) {
  const files = [];
  const folders = [];
  const walk = (rel) => {
    let entries;
    try {
      entries = readdirSync(path.join(root, rel), { withFileTypes: true });
    } catch {
      return;
    }
    folders.push(rel);
    for (const one of entries) {
      if (one.name.startsWith(".")) continue;
      const at = `${rel}/${one.name}`;
      if (one.isDirectory()) {
        if (!SKIP.has(one.name) && !skip?.has(one.name)) walk(at);
      } else if (one.isFile() && one.name.endsWith(".dart") && !GENERATED.test(one.name)) files.push(at);
    }
  };
  walk("lib");
  return { files: files.sort(), folders: folders.sort() };
}

/** The app's package name and its dependencies' names (`dependencies:` only: what the app's own build can import), from pubspec.yaml. */
export function packageOf(root) {
  let text = "";
  try {
    text = readFileSync(path.join(root, "pubspec.yaml"), "utf8");
  } catch {
    return { name: null, dependencies: new Set() };
  }
  const name = /^name:\s*["']?([A-Za-z_]\w*)["']?\s*$/m.exec(text)?.[1] ?? null;
  const dependencies = new Set();
  const lines = text.split("\n");
  const at = lines.findIndex((line) => /^dependencies:\s*(?:#.*)?$/.test(line));
  if (at >= 0) {
    let indent = null;
    for (const line of lines.slice(at + 1)) {
      if (/^\S/.test(line)) break;
      const found = /^(\s+)([A-Za-z_]\w*)\s*:/.exec(line);
      if (!found) continue;
      indent ??= found[1].length;
      if (found[1].length === indent) dependencies.add(found[2]);
    }
  }
  return { name, dependencies };
}

/** The sites a part keeps in the index: enough to choose a specimen's call, never every line of a big app. */
const SITES_KEPT = 60;
const escape = (name) => name.replace(/\$/g, "\\$");

/** The calls of `names` in one file read, `{ name, line, at, in, args, text }`, outside each name's own class. */
function sitesIn(read, names, ownSpans) {
  const out = [];
  if (names.size === 0) return out;
  const pattern = new RegExp(`(?<![\\w$.])(?<!\\b(?:class|extends|with|implements|enum|mixin|typedef)\\s+)(${[...names].map(escape).join("|")})(?:\\.${IDENT})?\\s*(?:<[^<>()]*>)?\\s*\\(`, "g");
  const tops = read.classes;
  for (const found of read.code.matchAll(pattern)) {
    const name = found[1];
    const at = found.index;
    if ((ownSpans.get(name) ?? []).some((span) => span.file === read.file && at > span.open && at < span.close)) continue;
    const paren = at + found[0].length - 1;
    const close = matchClose(read.code, paren);
    if (close < 0) continue;
    const args = callArgs(read.src, read.code, paren, close);
    const top = tops.find((one) => at > one.open && at < one.close) ?? null;
    const lineStart = read.src.lastIndexOf("\n", at) + 1;
    const lineEnd = read.src.indexOf("\n", at);
    out.push({
      name,
      line: lineAt(read.src, at),
      in: top?.name ?? null,
      args: Object.fromEntries(Object.entries(args.named).map(([key, value]) => [key, value.text.length > 80 ? `${value.text.slice(0, 77)}...` : value.text])),
      text: read.src.slice(lineStart, lineEnd < 0 ? undefined : lineEnd).trim().slice(0, 200),
    });
  }
  return out;
}

/**
 * The adapter's `sourceIndex` for a Flutter app (`components.mjs` `buildIndex`): `{ components, raw, files, folders }`, an entry
 * per file declaring a part, in the index's shape (`exports`, `importedBy`, `props`, `doc`, `draws`, `example`) plus
 * `dart: { parts: { <name>: { base, line, doc, params, props, switches, bodyRaw, sites, uses } } }`. `ctx.rawTable.dart` is the
 * raw-control table (Flutter's when none is given).
 */
export function dartIndex(root, ctx = {}) {
  const { files, folders } = dartFiles(root, { skip: null });
  const table = ctx.rawTable?.dart ?? rawTableFor("flutter").dart;
  const reads = new Map();
  const raw = {};
  for (const file of files) {
    let text;
    try {
      text = readFileSync(path.join(root, file), "utf8");
    } catch {
      continue;
    }
    const read = { ...readDart(text), file };
    reads.set(file, read);
    const counted = countRaw(text, table, "dart");
    if (Object.keys(counted).length > 0) raw[file] = counted;
  }

  /* The project's enums, and its parts settled across files: a class on another file's part is a part. */
  const enums = Object.assign({}, ...[...reads.values()].map((one) => one.enums));
  const declared = new Map();
  for (const [file, read] of reads) for (const cls of read.classes) if (!declared.has(cls.name)) declared.set(cls.name, { file, cls });
  const isPart = new Map();
  const settle = (name, seen = new Set()) => {
    if (isPart.has(name)) return isPart.get(name);
    if (seen.has(name)) return false;
    seen.add(name);
    const one = declared.get(name);
    const base = one?.cls.base;
    const answer = Boolean(one) && Boolean(base) && (WIDGET_BASES.has(base) || settle(base, seen));
    isPart.set(name, answer);
    return answer;
  };
  const parts = [...declared.keys()].filter((name) => settle(name) && !name.startsWith("_") && !SCREEN_NAME.test(name));
  const partSet = new Set(parts);

  /* Where each part's own class is, so a call inside it (its constructor) is not a use. */
  const ownSpans = new Map(parts.map((name) => [name, [{ file: declared.get(name).file, open: declared.get(name).cls.open, close: declared.get(name).cls.close }]]));
  const sitesOf = new Map(parts.map((name) => [name, []]));
  const drawsOf = new Map();
  for (const [file, read] of reads)
    for (const site of sitesIn(read, partSet, ownSpans)) {
      sitesOf.get(site.name).push({ file, ...site });
      if (site.in) (drawsOf.get(`${file}#${site.in}`) ?? drawsOf.set(`${file}#${site.in}`, new Set()).get(`${file}#${site.in}`)).add(site.name);
    }

  const components = {};
  for (const [file, read] of reads) {
    const own = read.classes.filter((cls) => partSet.has(cls.name) && declared.get(cls.name).file === file);
    if (own.length === 0) continue;
    const entryParts = {};
    const users = new Set();
    const props = {};
    const draws = new Set();
    let example = null;
    for (const cls of own) {
      const fields = fieldsOf(read.code, cls.open, cls.close);
      const params = paramsOf(read.src, read.code, cls.name, cls.open, cls.close, fields);
      const variants = {};
      const switches = [];
      for (const param of params) {
        const type = (param.type ?? "").replace(/\?$/, "");
        if (enums[type]) variants[param.name] = enums[type];
        else if (type === "bool") switches.push(param.name);
      }
      for (const [key, values] of Object.entries(variants)) props[key] ??= values;
      /* A StatefulWidget draws in its State. */
      const state = read.classes.find((one) => one.base === "State" && one.typeArgs === cls.name);
      const bodies = [cls, ...(state ? [state] : [])];
      const bodyRaw = {};
      for (const body of bodies)
        for (const [name, count] of Object.entries(countRaw(read.src.slice(body.open, body.close + 1), table, "dart"))) bodyRaw[name] = (bodyRaw[name] ?? 0) + count;
      for (const name of Object.keys(bodyRaw)) draws.add(name);
      for (const body of bodies) for (const name of drawsOf.get(`${file}#${body.name}`) ?? []) draws.add(name);
      const uses = sitesOf.get(cls.name) ?? [];
      for (const one of uses) if (one.file !== file) users.add(one.file);
      if (!example) {
        const first = uses.find((one) => one.file !== file) ?? uses[0];
        if (first) example = { file: first.file, line: first.line, text: first.text, name: cls.name, approved: false };
      }
      entryParts[cls.name] = { base: cls.base, line: cls.line, doc: cls.doc, params, props: variants, switches, bodyRaw, sites: uses.slice(0, SITES_KEPT), uses: uses.length };
    }
    components[file] = {
      exports: own.map((cls) => cls.name).sort(),
      importedBy: [...users].sort(),
      props,
      doc: own[0].doc,
      draws: [...draws].sort(),
      example,
      language: "dart",
      dart: { parts: entryParts },
    };
  }
  return { components, raw, files, folders };
}

/* ------------------------------------------------------------------ routes */

/** A route's two halves joined: a child's relative path under its parent's, an absolute one as written. */
const joinRoute = (parent, child) => {
  if (child.startsWith("/")) return child;
  const base = parent && parent !== "/" ? parent.replace(/\/+$/, "") : "";
  return `${base}/${child}`;
};

/** go_router's `GoRoute(path: ...)` calls of one file read, nested ones joined under their parent's path. */
function goRoutesOf(read) {
  const calls = [];
  for (const found of read.code.matchAll(/(?<![\w$.])GoRoute\s*\(/g)) {
    const open = found.index + found[0].length - 1;
    const close = matchClose(read.code, open);
    if (close < 0) continue;
    const given = callArgs(read.src, read.code, open, close).named.path;
    const literal = given ? stringAt(read.src, given.at) : null;
    calls.push({ open, close, path: literal?.plain ? literal.value : null });
  }
  const routes = [];
  for (const call of calls) {
    if (call.path === null) continue;
    const parents = calls.filter((one) => one !== call && one.open < call.open && one.close > call.close && one.path !== null).sort((a, b) => a.open - b.open);
    let full = "/";
    for (const parent of parents) full = joinRoute(full, parent.path);
    routes.push(joinRoute(full, call.path));
  }
  return routes;
}

/** A Navigator's named routes in one file read: the keys of a `routes:` map, and the `case '/x':` of an onGenerateRoute. */
function namedRoutesOf(read) {
  const routes = [];
  for (const found of read.code.matchAll(/\broutes\s*:\s*(?:const\s*)?(?:<[^>]*>)?\s*\{/g)) {
    const open = found.index + found[0].length - 1;
    const close = matchClose(read.code, open);
    if (close < 0) continue;
    let depth = 0;
    for (let at = open + 1; at < close; at += 1) {
      const c = read.code[at];
      if (OPENERS[c]) depth += 1;
      else if (c === ")" || c === "]" || c === "}") depth -= 1;
      else if (depth === 0 && (c === "'" || c === '"')) {
        const literal = stringAt(read.src, at);
        if (!literal) continue;
        let next = literal.end;
        while (/\s/.test(read.src[next] ?? "")) next += 1;
        if (read.src[next] === ":" && literal.plain && literal.value.startsWith("/")) routes.push(literal.value);
        at = literal.end - 1;
      }
    }
  }
  if (/\bonGenerateRoute\b/.test(read.code))
    for (const found of read.code.matchAll(/\bcase\s+(?=['"])/g)) {
      const literal = stringAt(read.src, found.index + found[0].length);
      if (literal?.plain && literal.value.startsWith("/")) routes.push(literal.value);
    }
  return routes;
}

/**
 * The app's routes, `[{ route, file, dynamic }]` sorted by route: go_router's paths (a nested route under its parent's; a shell
 * route adds none) and a Navigator's named routes. A route found in two files is the first file's, in file order; `:id` is dynamic.
 */
export function dartRoutes(root) {
  const byRoute = new Map();
  for (const file of dartFiles(root).files) {
    let text;
    try {
      text = readFileSync(path.join(root, file), "utf8");
    } catch {
      continue;
    }
    if (!/\b(?:GoRoute|routes|onGenerateRoute)\b/.test(text)) continue;
    const read = readDart(text);
    for (const route of [...goRoutesOf(read), ...namedRoutesOf(read)]) if (!byRoute.has(route)) byRoute.set(route, { route, file, dynamic: /(?:^|\/):/.test(route) });
  }
  return [...byRoute.values()].sort((a, b) => (a.route < b.route ? -1 : a.route > b.route ? 1 : 0));
}
