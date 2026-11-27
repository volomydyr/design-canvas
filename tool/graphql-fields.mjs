/**
 * design-canvas: which fields a GraphQL operation asks for, read from the project's own documents, so a hand-written `answer`
 * rule (`network` in the declaration) is checked against them before anything is built or opened.
 *
 * An answer that lacks a field the operation selects is a reply the app's client cannot use: a normalizing cache reports the
 * field missing and hands the page no data, and code that reads the field finds nothing. The page then draws its failed or
 * empty state, and the picture is wrong in a way no claim catches. Comparing the answer with the selection finds this in
 * milliseconds.
 *
 * Where documents are read from: the project's source files (`.graphql`, `.gql` and script files), found by `git grep` over
 * tracked and untracked files git does not ignore, or, outside a git checkout, by a bounded walk that skips dependencies and
 * build folders. Two forms are read:
 *   - GraphQL text: a `.graphql` file, a `gql`/`graphql` template, a plain string. `query Name`, `mutation Name` and
 *     `subscription Name` open an operation; `fragment Name on Type` a fragment, found in the same file or anywhere else.
 *   - A document stored as a JSON syntax tree (codegen's `{"kind":"Document","definitions":[...]}`), read when that object is
 *     valid JSON on its own. One that is not (unquoted keys, a spread of another constant's definitions) gives no verdict.
 *
 * What gives no verdict, and so never a problem: an operation not found, a document that cannot be read (a file over 32 MB, a
 * walk that stopped at its limits), a fragment that is not
 * found, a field under `@include`/`@skip` with a variable, a `@client` field (the server never sends it), `__typename`, an
 * inline fragment on a type the answer does not name in `__typename`, fragments on more than one type with no `__typename`, a
 * value that is null or not an object. When one name has several different documents in the project, only a field every one of
 * them asks for counts as missing.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { spawnSync } from "node:child_process";
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";

/** A GraphQL name, which is also what makes a name safe inside a search pattern. */
const NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** The files a document may live in. Markdown and other prose are left out: an example there is not the app's. */
const EXTENSIONS = ["graphql", "gql", "ts", "tsx", "js", "jsx", "mjs", "cjs", "mts", "cts", "vue", "svelte", "astro"];
const EXTENSION = new RegExp(`\\.(?:${EXTENSIONS.join("|")})$`);

/** Folders never read: dependencies, build output, the canvas's own folder. */
const SKIPPED_DIRS = new Set(["node_modules", ".git", ".next", ".next-canvas", "dist", "build", "out", "coverage", ".turbo", ".cache", "design-canvas", "Pods", ".expo", ".svelte-kit", ".nuxt", ".output", "vendor"]);

/** A file larger than this is not read, and a search that meets one is not complete; a walk past these totals is not either. */
const MAX_FILE_BYTES = 32 * 1024 * 1024;
const WALK_MAX_FILES = 30_000;
const WALK_MAX_BYTES = 400 * 1024 * 1024;

/** How many items of a list in an answer are compared: enough to find a field missing from every row. */
const LIST_ITEMS = 50;

/* ------------------------------------------------------------------ reading GraphQL text */

/**
 * The tokens of GraphQL text from `at`: names, punctuators, strings and numbers. Commas, whitespace and `#` comments are skipped,
 * and so is an escaped line break (`\n` in a script string that holds the document). Anything else (a backtick, `${`) ends
 * the text: what follows is the script around the document.
 */
function lexer(text, at) {
  let pos = at;
  const skip = () => {
    for (;;) {
      const char = text[pos];
      if (char === undefined) return;
      if (char === " " || char === "\t" || char === "\n" || char === "\r" || char === "," || char === "﻿") pos += 1;
      else if (char === "\\" && /[nrt]/.test(text[pos + 1] ?? "")) pos += 2;
      else if (char === "#") while (pos < text.length && text[pos] !== "\n" && text[pos] !== "\r") pos += 1;
      else return;
    }
  };
  const read = () => {
    skip();
    const char = text[pos];
    if (char === undefined) return { kind: "end" };
    if (/[A-Za-z_]/.test(char)) {
      const start = pos;
      while (/[A-Za-z0-9_]/.test(text[pos] ?? "")) pos += 1;
      return { kind: "name", value: text.slice(start, pos) };
    }
    if (text.startsWith("...", pos)) {
      pos += 3;
      return { kind: "punct", value: "..." };
    }
    if ("{}()[]:@$!=|&".includes(char)) {
      pos += 1;
      return { kind: "punct", value: char };
    }
    /* A string inside a script's double-quoted string: `\"open\"`. */
    if (char === "\\" && text[pos + 1] === '"') {
      const end = text.indexOf('\\"', pos + 2);
      if (end === -1 || text.slice(pos + 2, end).includes("\n")) return { kind: "other" };
      pos = end + 2;
      return { kind: "string" };
    }
    if (char === '"') {
      if (text.startsWith('"""', pos)) {
        const end = text.indexOf('"""', pos + 3);
        if (end === -1) return { kind: "other" };
        pos = end + 3;
      } else {
        pos += 1;
        while (pos < text.length && text[pos] !== '"' && text[pos] !== "\n") pos += text[pos] === "\\" ? 2 : 1;
        if (text[pos] !== '"') return { kind: "other" };
        pos += 1;
      }
      return { kind: "string" };
    }
    if (/[-0-9]/.test(char)) {
      const start = pos;
      pos += 1;
      while (/[0-9.eE+-]/.test(text[pos] ?? "")) pos += 1;
      return { kind: "number", value: text.slice(start, pos) };
    }
    return { kind: "other" };
  };
  let ahead = null;
  return {
    peek: () => (ahead ??= read()),
    next: () => {
      const token = ahead ?? read();
      ahead = null;
      return token;
    },
  };
}

class Unreadable extends Error {}
const fail = () => {
  throw new Unreadable();
};
const isPunct = (token, value) => token.kind === "punct" && token.value === value;

/** Skips a balanced `( ... )` or `[ ... ]` the lexer is about to read. */
function skipBalanced(lex, open, close) {
  if (!isPunct(lex.next(), open)) fail();
  let depth = 1;
  while (depth > 0) {
    const token = lex.next();
    if (token.kind === "end" || token.kind === "other") fail();
    if (isPunct(token, open)) depth += 1;
    else if (isPunct(token, close)) depth -= 1;
  }
}

/** Directives: `[{ name, if }]`, `if` being the literal `true`/`false` an `@include` or `@skip` gives, or null (a variable). */
function readDirectives(lex) {
  const out = [];
  while (isPunct(lex.peek(), "@")) {
    lex.next();
    const name = lex.next();
    if (name.kind !== "name") fail();
    const directive = { name: name.value, if: null };
    if (isPunct(lex.peek(), "(")) {
      lex.next();
      let depth = 1;
      let last = null;
      while (depth > 0) {
        const token = lex.next();
        if (token.kind === "end" || token.kind === "other") fail();
        if (isPunct(token, "(") || isPunct(token, "[") || isPunct(token, "{")) depth += 1;
        else if (isPunct(token, ")") || isPunct(token, "]") || isPunct(token, "}")) depth -= 1;
        else if (depth === 1 && last?.kind === "name" && last.value === "if" && token.kind === "punct" && token.value === ":") {
          const value = lex.peek();
          if (value.kind === "name" && (value.value === "true" || value.value === "false")) directive.if = value.value === "true";
        }
        last = token;
      }
    }
    out.push(directive);
  }
  return out;
}

/**
 * Whether a selection is left out of some replies (`@include`/`@skip` on a variable, `@defer`), and whether the server never
 * sends it (`@client`).
 */
function flags(directives) {
  let conditional = false;
  let client = false;
  for (const one of directives) {
    if (one.name === "include" && one.if !== true) conditional = true;
    if (one.name === "skip" && one.if !== false) conditional = true;
    if (one.name === "defer") conditional = true;
    if (one.name === "client") client = true;
  }
  return { conditional, client };
}

/**
 * One selection set, as a list: `{ kind: "field", key, set }` (key the response key, its alias or its name), `{ kind: "spread",
 * name }` and `{ kind: "inline", type, set }`, each with `conditional` and `client`.
 */
function readSet(lex) {
  if (!isPunct(lex.next(), "{")) fail();
  const items = [];
  for (;;) {
    const token = lex.next();
    if (isPunct(token, "}")) return items;
    if (isPunct(token, "...")) {
      const after = lex.peek();
      if (after.kind === "name" && after.value !== "on") {
        lex.next();
        items.push({ kind: "spread", name: after.value, ...flags(readDirectives(lex)) });
        continue;
      }
      let type = null;
      if (after.kind === "name") {
        lex.next();
        const named = lex.next();
        if (named.kind !== "name") fail();
        type = named.value;
      }
      const own = flags(readDirectives(lex));
      items.push({ kind: "inline", type, ...own, set: readSet(lex) });
      continue;
    }
    if (token.kind !== "name") fail();
    let key = token.value;
    let name = token.value;
    if (isPunct(lex.peek(), ":")) {
      lex.next();
      const real = lex.next();
      if (real.kind !== "name") fail();
      name = real.value;
    }
    if (isPunct(lex.peek(), "(")) skipBalanced(lex, "(", ")");
    const own = flags(readDirectives(lex));
    const set = isPunct(lex.peek(), "{") ? readSet(lex) : null;
    items.push({ kind: "field", key, name, ...own, set });
  }
}

/** The operation that opens at `at` (`query Name ...`): `{ type, name, set }`, or null when what follows is not one. */
export function operationAt(text, at) {
  try {
    const lex = lexer(text, at);
    const type = lex.next();
    const name = lex.next();
    if (type.kind !== "name" || !["query", "mutation", "subscription"].includes(type.value) || name.kind !== "name") return null;
    if (isPunct(lex.peek(), "(")) skipBalanced(lex, "(", ")");
    readDirectives(lex);
    return { type: type.value, name: name.value, set: readSet(lex) };
  } catch (error) {
    if (error instanceof Unreadable) return null;
    throw error;
  }
}

/** The fragment that opens at `at` (`fragment Name on Type ...`): `{ name, type, set }`, or null. */
export function fragmentAt(text, at) {
  try {
    const lex = lexer(text, at);
    const word = lex.next();
    const name = lex.next();
    const on = lex.next();
    const type = lex.next();
    if (word.value !== "fragment" || name.kind !== "name" || on.value !== "on" || type.kind !== "name") return null;
    readDirectives(lex);
    return { name: name.value, type: type.value, set: readSet(lex) };
  } catch (error) {
    if (error instanceof Unreadable) return null;
    throw error;
  }
}

/* ------------------------------------------------------------------ reading a JSON syntax tree */

/** The end (exclusive) of the JSON object that opens at `at`, strings respected, or -1. */
function objectEnd(text, at) {
  let depth = 0;
  for (let pos = at; pos < text.length; pos += 1) {
    const char = text[pos];
    if (char === '"') {
      pos += 1;
      while (pos < text.length && text[pos] !== '"') pos += text[pos] === "\\" ? 2 : 1;
    } else if (char === "{") depth += 1;
    else if (char === "}") {
      depth -= 1;
      if (depth === 0) return pos + 1;
    }
  }
  return -1;
}

function astDirectives(list) {
  return (list ?? []).map((one) => {
    const arg = (one?.arguments ?? []).find((each) => each?.name?.value === "if");
    return { name: one?.name?.value, if: arg?.value?.kind === "BooleanValue" ? Boolean(arg.value.value) : null };
  });
}

/** A JSON selection set in the same shape `readSet` gives. Throws on a node it does not know. */
function astSet(node) {
  const items = [];
  for (const one of node?.selections ?? fail()) {
    const own = flags(astDirectives(one.directives));
    if (one.kind === "Field") items.push({ kind: "field", key: one.alias?.value ?? one.name.value, name: one.name.value, ...own, set: one.selectionSet ? astSet(one.selectionSet) : null });
    else if (one.kind === "FragmentSpread") items.push({ kind: "spread", name: one.name.value, ...own });
    else if (one.kind === "InlineFragment") items.push({ kind: "inline", type: one.typeCondition?.name?.value ?? null, ...own, set: astSet(one.selectionSet) });
    else fail();
  }
  return items;
}

/**
 * The documents stored as JSON syntax trees in a file that mention one of `names`: `{ operations, fragments, unread }`,
 * `unread` counting the ones that mention a name and do not parse.
 */
function astDocuments(text, names) {
  const out = { operations: [], fragments: [], unread: 0 };
  const opener = /\{\s*"kind"\s*:\s*"Document"/g;
  for (const match of text.matchAll(opener)) {
    const end = objectEnd(text, match.index);
    if (end < 0) continue;
    const raw = text.slice(match.index, end);
    if (!names.some((name) => raw.includes(`"${name}"`))) continue;
    let doc;
    try {
      doc = JSON.parse(raw);
    } catch {
      out.unread += 1;
      continue;
    }
    for (const definition of doc?.definitions ?? []) {
      try {
        if (definition?.kind === "OperationDefinition" && definition.name?.value)
          out.operations.push({ type: definition.operation, name: definition.name.value, set: astSet(definition.selectionSet) });
        else if (definition?.kind === "FragmentDefinition")
          out.fragments.push({ name: definition.name.value, type: definition.typeCondition?.name?.value ?? null, set: astSet(definition.selectionSet) });
      } catch (error) {
        if (!(error instanceof Unreadable) && !(error instanceof TypeError)) throw error;
        out.unread += 1;
      }
    }
  }
  return out;
}

/* ------------------------------------------------------------------ finding the files */

const alternation = (names) => names.join("|");

/** Every source file under `root` whose text matches one of the extended regular expressions `patterns` (POSIX, for git). */
function grepFiles(root, patterns) {
  const run = spawnSync(
    "git",
    ["-C", root, "grep", "-l", "-I", "-E", "--untracked", ...patterns.flatMap((one) => ["-e", one]), "--", ...EXTENSIONS.map((ext) => `*.${ext}`)],
    { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
  );
  if (run.status === 1) return { files: [], complete: true };
  if (run.status !== 0) return null;
  const files = run.stdout
    .split("\n")
    .filter(Boolean)
    .map((one) => path.join(root, one))
    .filter((file) => !path.relative(root, file).split(path.sep).some((part) => SKIPPED_DIRS.has(part)));
  return { files, complete: true };
}

/** The same outside a git checkout: a walk with limits, `complete` false when it stopped at one. */
function walkFiles(root, regexes) {
  const files = [];
  let seen = 0;
  let bytes = 0;
  let complete = true;
  const visit = (dir) => {
    let entries = [];
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (!complete) return;
      const at = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!SKIPPED_DIRS.has(entry.name) && !entry.name.startsWith(".")) visit(at);
        continue;
      }
      if (!entry.isFile() || !EXTENSION.test(entry.name)) continue;
      seen += 1;
      let size = 0;
      try {
        size = statSync(at).size;
      } catch {
        continue;
      }
      if (size > MAX_FILE_BYTES) {
        complete = false;
        return;
      }
      bytes += size;
      if (seen > WALK_MAX_FILES || bytes > WALK_MAX_BYTES) {
        complete = false;
        return;
      }
      let text = "";
      try {
        text = readFileSync(at, "utf8");
      } catch {
        continue;
      }
      if (regexes.some((one) => one.test(text))) files.push(at);
    }
  };
  visit(root);
  return { files, complete };
}

/** Files that may hold one of `names`, by git or by a walk: `{ files, complete }`. */
function filesNaming(root, kinds, names) {
  const list = alternation(names);
  const ere = [];
  const js = [];
  if (kinds.includes("operation")) {
    ere.push(`(query|mutation|subscription)[[:space:]]+(${list})([^A-Za-z0-9_]|$)`);
    js.push(new RegExp(`\\b(?:query|mutation|subscription)\\s+(?:${list})(?![A-Za-z0-9_])`));
  }
  if (kinds.includes("fragment")) {
    ere.push(`fragment[[:space:]]+(${list})[[:space:]]+on([^A-Za-z0-9_]|$)`);
    js.push(new RegExp(`\\bfragment\\s+(?:${list})\\s+on\\b`));
  }
  ere.push(`"value"[[:space:]]*:[[:space:]]*"(${list})"`);
  js.push(new RegExp(`"value"\\s*:\\s*"(?:${list})"`));
  return grepFiles(root, ere) ?? walkFiles(root, js);
}

function readText(file) {
  try {
    if (statSync(file).size > MAX_FILE_BYTES) return null;
    return readFileSync(file, "utf8");
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ the operations of a project */

/** Results per project and name, for this process: a run asks once even when several checks need the same operation. */
const memo = new Map();

/**
 * The operations named `names` in the project at `root`: a Map of name to `{ copies, unread, complete }`, `copies` every readable
 * document of that name (`{ type, set, file }`), `unread` the places that name it and cannot be read, `complete` false when the
 * search could not cover the project. `fragments` holds every fragment those operations spread, by name: `{ type, set }`, or null
 * when the project holds different fragments of that name. A fragment that is not found is not in it.
 */
export function findOperations(root, names) {
  const wanted = [...new Set(names)].filter((name) => NAME.test(name));
  const key = (name) => `${path.resolve(root)}\0${name}`;
  const missing = wanted.filter((name) => !memo.has(key(name)));
  if (missing.length > 0) {
    const found = filesNaming(root, ["operation"], missing);
    const result = new Map(missing.map((name) => [name, { copies: [], unread: 0, complete: Boolean(found?.complete), texts: new Map() }]));
    for (const file of found?.files ?? []) {
      const text = readText(file);
      /* A file that names one of them and cannot be read may hold any of them. */
      if (text === null) {
        for (const entry of result.values()) entry.unread += 1;
        continue;
      }
      for (const name of missing) {
        const entry = result.get(name);
        for (const match of text.matchAll(new RegExp(`\\b(?:query|mutation|subscription)\\s+${name}(?![A-Za-z0-9_])`, "g"))) {
          const operation = operationAt(text, match.index);
          if (operation?.name === name) {
            entry.copies.push({ ...operation, file });
            entry.texts.set(file, text);
          } else if (!/^\s*(?:\/\/|\*|#)/.test(text.slice(text.lastIndexOf("\n", match.index) + 1, match.index))) entry.unread += 1;
        }
        const ast = astDocuments(text, [name]);
        for (const operation of ast.operations.filter((one) => one.name === name)) {
          entry.copies.push({ ...operation, file });
          entry.texts.set(file, text);
        }
        entry.unread += ast.unread;
      }
    }
    for (const [name, entry] of result) memo.set(key(name), entry);
  }
  const out = new Map(wanted.map((name) => [name, memo.get(key(name))]));
  return { operations: out, fragments: fragmentsFor(root, [...out.values()]) };
}

/** The spreads in a selection, deep. */
function spreadsIn(set, into = new Set()) {
  for (const item of set ?? []) {
    if (item.kind === "spread") into.add(item.name);
    if (item.set) spreadsIn(item.set, into);
  }
  return into;
}

/** Fragments per project and name, for this process: `{ type, set }`, null when the project holds different ones, "none". */
const fragmentMemo = new Map();

/**
 * Every fragment the copies spread, deep, by name: read from the copies' own files first, then from anywhere in the project.
 * A fragment that is not found, or that the project defines differently in two places, is left out.
 */
function fragmentsFor(root, entries) {
  const key = (name) => `${path.resolve(root)}\0${name}`;
  const own = new Map();
  for (const entry of entries) for (const [file, text] of entry?.texts ?? []) own.set(file, text);
  const read = (texts, names) => {
    const found = new Map();
    const add = (fragment) => {
      const known = found.get(fragment.name);
      const shape = { type: fragment.type, set: fragment.set };
      if (known === undefined) found.set(fragment.name, shape);
      else if (known !== null && JSON.stringify(known) !== JSON.stringify(shape)) found.set(fragment.name, null);
    };
    for (const text of texts)
      for (const name of names) {
        for (const match of text.matchAll(new RegExp(`\\bfragment\\s+${name}\\s+on\\b`, "g"))) {
          const fragment = fragmentAt(text, match.index);
          if (fragment?.name === name) add(fragment);
        }
        for (const fragment of astDocuments(text, [name]).fragments) if (fragment.name === name) add(fragment);
      }
    return found;
  };
  const fragments = new Map();
  let wanted = new Set();
  for (const entry of entries) for (const copy of entry?.copies ?? []) spreadsIn(copy.set, wanted);
  for (let round = 0; round < 8 && wanted.size > 0; round += 1) {
    const names = [...wanted].filter((name) => NAME.test(name) && !fragments.has(name));
    const unknown = names.filter((name) => !fragmentMemo.has(key(name)));
    if (unknown.length > 0) {
      const texts = [...own.values()];
      for (const file of filesNaming(root, ["fragment"], unknown)?.files ?? []) {
        if (own.has(file)) continue;
        const text = readText(file);
        if (text !== null) texts.push(text);
      }
      const found = read(texts, unknown);
      for (const name of unknown) fragmentMemo.set(key(name), found.has(name) ? found.get(name) : "none");
    }
    const next = new Set();
    for (const name of names) {
      const fragment = fragmentMemo.get(key(name));
      if (fragment && fragment !== "none") {
        fragments.set(name, fragment);
        spreadsIn(fragment.set, next);
      } else fragments.set(name, null);
    }
    wanted = new Set([...next].filter((name) => !fragments.has(name)));
  }
  for (const [name, fragment] of fragments) if (!fragment) fragments.delete(name);
  return fragments;
}

/**
 * Whether the project names `name` as an operation, or might: true when a document of that name is read, null when a place that
 * may be one cannot be read, the search could not cover the project, or a script names it as an `operationName`; false only
 * when a complete search finds none of those.
 */
export function operationNamed(root, name) {
  if (!NAME.test(name)) return false;
  const entry = findOperations(root, [name]).operations.get(name);
  if (entry.copies.length > 0) return true;
  if (entry.unread > 0 || !entry.complete) return null;
  const sent = grepFiles(root, [`operationName.{0,40}["'\`]${name}["'\`]`]) ?? walkFiles(root, [new RegExp(`operationName.{0,40}["'\`]${name}["'\`]`)]);
  if (!sent?.complete) return null;
  return sent.files.length > 0 ? null : false;
}

/* ------------------------------------------------------------------ an answer against a selection */

/**
 * The fields of one selection that apply to `value`: its own fields, an inline fragment with no type, and the typed fragments
 * the answer can be matched to. With `__typename` in the value, a typed fragment applies when its type is that name. Without
 * it, named fragments that all share one type apply (the usual reuse of a fragment on its own field's type); an inline
 * fragment on a type, or fragments on several types, give no verdict.
 */
function fieldsFor(set, value, fragments, seen = new Set()) {
  const fields = [];
  const typed = [];
  for (const item of set) {
    if (item.conditional || item.client) continue;
    if (item.kind === "field") fields.push(item);
    else if (item.kind === "inline" && item.type === null) fields.push(...fieldsFor(item.set, value, fragments, seen));
    else if (item.kind === "inline") typed.push({ type: item.type, set: item.set, named: false });
    else if (item.kind === "spread") {
      const fragment = fragments.get(item.name);
      if (fragment && !seen.has(item.name)) typed.push({ type: fragment.type, set: fragment.set, named: true, name: item.name });
    }
  }
  const typename = typeof value.__typename === "string" ? value.__typename : null;
  const types = new Set(typed.map((one) => one.type));
  const applies = typename !== null ? typed.filter((one) => one.type === typename) : types.size === 1 && typed.every((one) => one.named) ? typed : [];
  for (const one of applies) fields.push(...fieldsFor(one.set, value, fragments, new Set([...seen, ...(one.name ? [one.name] : [])])));
  return fields;
}

function collectMissing(set, value, at, fragments, out) {
  if (value === null || value === undefined) return;
  if (Array.isArray(value)) {
    for (const one of value.slice(0, LIST_ITEMS)) collectMissing(set, one, `${at}[]`, fragments, out);
    return;
  }
  if (typeof value !== "object") return;
  for (const field of fieldsFor(set, value, fragments)) {
    if (field.name === "__typename") continue;
    const where = at ? `${at}.${field.key}` : field.key;
    if (!Object.prototype.hasOwnProperty.call(value, field.key)) out.add(where);
    else if (field.set) collectMissing(field.set, value[field.key], where, fragments, out);
  }
}

/**
 * The fields an operation's selection asks for that `data` (an answer's `data`) lacks, as paths (`order.lines[].price`), in the
 * order the selection names them. A field that is present as null is not missing.
 */
export function missingFields(set, data, fragments = new Map()) {
  const out = new Set();
  collectMissing(set, data, "", fragments, out);
  return [...out];
}

/**
 * The fields every readable document named `name` asks for and `data` lacks, or null when there is no verdict (no readable
 * document of that name, or a place naming it that cannot be read, so a different selection may be the one sent).
 */
export function answerMissing(root, name, data) {
  if (data === null || typeof data !== "object" || Array.isArray(data)) return null;
  const { operations, fragments } = findOperations(root, [name]);
  const entry = operations.get(name);
  if (!entry || entry.copies.length === 0 || entry.unread > 0 || !entry.complete) return null;
  let common = null;
  for (const copy of entry.copies) {
    const missing = missingFields(copy.set, data, fragments);
    common = common === null ? missing : common.filter((one) => missing.includes(one));
  }
  return { missing: common ?? [], files: [...new Set(entry.copies.map((copy) => path.relative(root, copy.file).split(path.sep).join("/")))] };
}

/** Forget what was read: for tests that write a project between two calls. */
export function forgetDocuments() {
  memo.clear();
  fragmentMemo.clear();
}
