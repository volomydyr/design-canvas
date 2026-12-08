#!/usr/bin/env node
/**
 * design-canvas — the sample data a canvas is photographed with, built once by a fixed procedure and kept.
 *
 *   node tool/sample.mjs --key <storage key> [--area local|session] [--from "<command>" | --base <file>] [--again]
 *   node tool/sample.mjs --key <storage key> --theirs <file>      data the reviewer gave, planted exactly as given
 *
 * An app that keeps its state in the browser is photographed with a value planted under one storage key (`storage` in
 * design-canvas/settings.json). This tool writes that value, so the same app gets the same sample on every run:
 *
 *   1. The base is what the project's own files build: `--from` (a command printing the stored JSON) or `--base` (a JSON file);
 *      with neither, the builder most of the project's test files import, run as is (`pickBase`). No base: nothing is written,
 *      and the sample is asked in the opening question round.
 *   2. The base is filled only from record literals the project's own test and fixture files hold (`fillSample`): a list whose
 *      records share a kind (a group-like field) keeps no kind at a single record when the app's code compares a list's length
 *      to 1 or 2, and a field the app's code reads that those records carry (an optional target, a date) is filled on at least
 *      one record. What the project's files cannot fill is listed, never made up.
 *   3. The result and a record of how it was made are kept in design-canvas/seeds/ (`<key>.json`, `<key>.sample.json`). A later
 *      call keeps the file byte for byte while the data shape is unchanged (the base's structure and the code evidence, never
 *      line numbers or unrelated edits), and builds it again only when that shape changed or with `--again`.
 *   4. The frozen clock (`clock`) comes from the sample's own latest time, never from the day of the run; a clock the settings
 *      already hold from elsewhere is kept.
 *
 * The start check (`sampleProblems`, called by snap-preflight's startChecks) refuses a planted file in design-canvas/seeds/ that
 * this tool did not write, or that was edited after it wrote it, unless the settings mark it as the reviewer's (`theirs: true`).
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { parts } from "./production-app.mjs";
import { projectFrom } from "./project-root.mjs";

const TOOL_FILE = fileURLToPath(import.meta.url);

export const SEEDS_DIR = "design-canvas/seeds";
/** Folders never read: dependencies, builds, the canvas itself. */
const SKIP_DIRS = new Set(["node_modules", ".git", "design-canvas", "dist", "build", ".next", "out", "coverage", ".turbo", ".cache", "vendor", "Pods", "DerivedData", ".venv", "venv", "__pycache__", ".svelte-kit", ".nuxt", ".expo"]);
/** Folders whose files are the project's tests, fixtures and seeds. */
const TEST_DIRS = new Set(["test", "tests", "__tests__", "spec", "specs", "e2e", "fixtures", "__fixtures__", "seeds", "seed", "mocks", "__mocks__", "testdata"]);
const CODE_EXT = new Set([".js", ".jsx", ".mjs", ".cjs", ".ts", ".tsx", ".html", ".vue", ".svelte"]);
const LITERAL_EXT = new Set([".js", ".jsx", ".mjs", ".cjs", ".ts", ".tsx", ".py", ".json", ".rb"]);
const MAX_FILE_BYTES = 2 * 1024 * 1024;
/** A literal smaller than this is a setting, not a record. */
const MIN_RECORD_KEYS = 3;
/** Share of a found record's keys the list's records already use. */
const KEY_OVERLAP = 0.6;
const BUILDER_TRIES = 3;
const BUILDER_TIMEOUT_MS = 30_000;
/** Epoch milliseconds read as times: years 2001 to 2100. */
const MS_MIN = 978_307_200_000;
const MS_MAX = 4_102_444_800_000;

const posix = (file) => file.split(path.sep).join("/");
const sha = (text) => createHash("sha256").update(text).digest("hex");
const isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const kindOf = (value) => (value === null ? "null" : Array.isArray(value) ? "array" : typeof value);
const filled = (value) => value !== null && value !== undefined && value !== "" && value !== false && value !== 0;

/** Every file of the project outside dependencies, builds and the canvas, as sorted project-relative paths. */
export function projectFiles(root) {
  const out = [];
  const visit = (dir) => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name.startsWith(".") && entry.name !== ".") continue;
      const at = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name)) visit(at);
      } else if (entry.isFile()) out.push(posix(path.relative(root, at)));
    }
  };
  visit(root);
  return out.sort();
}

export function isTestFile(rel) {
  const segments = rel.split("/");
  if (segments.slice(0, -1).some((one) => TEST_DIRS.has(one))) return true;
  const name = segments[segments.length - 1];
  return /[._-](test|spec)\.[a-z]+$/i.test(name) || /^test_.*\.py$/.test(name);
}

function readSmall(root, rel) {
  try {
    const file = path.join(root, rel);
    if (statSync(file).size > MAX_FILE_BYTES) return null;
    return readFileSync(file, "utf8");
  } catch {
    return null;
  }
}

/** The app's own code: every code file that is not a test, fixture or seed. */
export function appCode(root, files = projectFiles(root)) {
  return files
    .filter((rel) => CODE_EXT.has(path.extname(rel)) && !isTestFile(rel))
    .map((rel) => readSmall(root, rel) ?? "")
    .join("\n");
}

/** The code compares some list's length (or a set's size) to 1 or 2: it draws something only for more than one. */
export function countGates(code) {
  return (
    /\.(length|size)\s*(>=|<=|===|!==|==|!=|>|<)\s*[12]\b/.test(code) || /\b[12]\s*(>=|<=|===|!==|==|!=|>|<)\s*[\w$.]+\.(length|size)\b/.test(code)
  );
}

export const readsField = (code, field) => new RegExp(`\\.${escape(field)}(?![\\w$])|\\[\\s*['"\`]${escape(field)}['"\`]\\s*\\]`).test(code);
const mentions = (code, value) => new RegExp(`['"\`]${escape(value)}['"\`]`).test(code);

/* ---------- record literals in the project's own test and fixture files ---------- */

function readString(text, at) {
  const quote = text[at];
  let out = "";
  let i = at + 1;
  while (i < text.length) {
    const ch = text[i];
    if (ch === quote) return { value: out, end: i + 1 };
    if (ch === "\n") return null;
    if (ch === "\\") {
      const next = text[i + 1];
      const simple = { n: "\n", t: "\t", r: "\r", b: "\b", f: "\f", 0: "\0", "\\": "\\", "'": "'", '"': '"', "`": "`", "/": "/" };
      if (next in simple) {
        out += simple[next];
        i += 2;
        continue;
      }
      if (next === "u" && /^[0-9a-fA-F]{4}$/.test(text.slice(i + 2, i + 6))) {
        out += String.fromCharCode(parseInt(text.slice(i + 2, i + 6), 16));
        i += 6;
        continue;
      }
      if (next === "x" && /^[0-9a-fA-F]{2}$/.test(text.slice(i + 2, i + 4))) {
        out += String.fromCharCode(parseInt(text.slice(i + 2, i + 4), 16));
        i += 4;
        continue;
      }
      return null;
    }
    out += ch;
    i += 1;
  }
  return null;
}

const WORDS = { true: true, false: false, null: null, True: true, False: false, None: null };

/** A flat object literal at `at` (a `{`) whose values are all plain strings, numbers, booleans or null; null when it is not one. */
function flatLiteral(text, at) {
  const record = {};
  let i = at + 1;
  const space = () => {
    while (i < text.length && /\s/.test(text[i])) i += 1;
  };
  for (;;) {
    space();
    if (text[i] === "}") return { record, end: i + 1 };
    let key;
    if (text[i] === "'" || text[i] === '"') {
      const read = readString(text, i);
      if (!read) return null;
      key = read.value;
      i = read.end;
    } else {
      const word = /^[A-Za-z_$][\w$]*/.exec(text.slice(i, i + 80));
      if (!word) return null;
      key = word[0];
      i += key.length;
    }
    space();
    if (text[i] !== ":") return null;
    i += 1;
    space();
    let value;
    if (text[i] === "'" || text[i] === '"') {
      const read = readString(text, i);
      if (!read) return null;
      value = read.value;
      i = read.end;
    } else {
      const token = /^(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null|True|False|None)(?![\w$.])/.exec(text.slice(i, i + 40));
      if (!token) return null;
      value = token[1] in WORDS ? WORDS[token[1]] : Number(token[1]);
      i += token[1].length;
    }
    if (Object.hasOwn(record, key)) return null;
    record[key] = value;
    space();
    if (text[i] === ",") {
      i += 1;
      continue;
    }
    if (text[i] === "}") return { record, end: i + 1 };
    return null;
  }
}

/** Every flat record literal (at least three keys) in the project's test and fixture files, in path then position order. */
export function literalRecords(root, files = projectFiles(root)) {
  const out = [];
  for (const rel of files) {
    if (!isTestFile(rel) || !LITERAL_EXT.has(path.extname(rel))) continue;
    const text = readSmall(root, rel);
    if (!text) continue;
    for (let at = text.indexOf("{"); at !== -1; at = text.indexOf("{", at + 1)) {
      const found = flatLiteral(text, at);
      if (found && Object.keys(found.record).length >= MIN_RECORD_KEYS) out.push({ record: found.record, file: rel, at });
    }
  }
  return out;
}

/* ---------- the base ---------- */

const RUNNERS = { ".py": "python3", ".js": "node", ".mjs": "node", ".cjs": "node" };

/** The project's own builders: test-folder modules other test files import, the most imported first. */
export function builderCandidates(root, files = projectFiles(root)) {
  const tests = files.filter(isTestFile);
  const texts = new Map(tests.map((rel) => [rel, readSmall(root, rel) ?? ""]));
  const counted = [];
  for (const rel of tests) {
    const ext = path.extname(rel);
    if (!(ext in RUNNERS)) continue;
    const stem = escape(path.basename(rel, ext));
    const pattern =
      ext === ".py"
        ? new RegExp(`^\\s*(from\\s+(?:[\\w.]+\\.)?${stem}\\s+import\\b|import\\s+(?:[\\w.]+\\.)?${stem}\\b)`, "m")
        : new RegExp(`(from\\s+|\\bimport\\s+|require\\(\\s*|import\\(\\s*)['"][^'"]*\\/${stem}(\\.[cm]?js)?['"]`);
    let count = 0;
    for (const [other, text] of texts) if (other !== rel && pattern.test(text)) count += 1;
    if (count > 0) counted.push({ rel, count });
  }
  return counted.sort((a, b) => b.count - a.count || (a.rel < b.rel ? -1 : 1));
}

function runBuilder(root, command) {
  const [cmd, ...args] = parts(command);
  const run = spawnSync(cmd, args, { cwd: root, encoding: "utf8", timeout: BUILDER_TIMEOUT_MS, maxBuffer: 64 * 1024 * 1024 });
  if (run.status !== 0) return { error: `${command} ended with ${run.status ?? run.signal}: ${(run.stderr || "").trim().split("\n").slice(-3).join(" ")}` };
  try {
    const value = JSON.parse(run.stdout);
    return isRecord(value) || Array.isArray(value) ? { value } : { error: `${command} printed no JSON object` };
  } catch {
    return { error: `${command} printed no JSON` };
  }
}

/** The base: the named command or file, else the first of the project's builders that prints the stored JSON when run as is. */
export function pickBase(root, { from = null, base = null, files = null } = {}) {
  if (base) {
    try {
      return { value: JSON.parse(readFileSync(path.resolve(root, base), "utf8")), source: { file: posix(path.relative(root, path.resolve(root, base))) } };
    } catch (error) {
      return { error: `${base} is not readable JSON: ${error.message}` };
    }
  }
  if (from) {
    const ran = runBuilder(root, from);
    return ran.error ? ran : { value: ran.value, source: { command: from } };
  }
  const tried = [];
  for (const { rel } of builderCandidates(root, files ?? projectFiles(root)).slice(0, BUILDER_TRIES)) {
    const command = `${RUNNERS[path.extname(rel)]} ${rel}`;
    const ran = runBuilder(root, command);
    if (ran.value) return { value: ran.value, source: { command, picked: true } };
    tried.push(ran.error);
  }
  return { error: tried.length ? `none of the project's builders printed a sample: ${tried.join("; ")}` : "the project's tests and fixtures build no sample" };
}

/* ---------- lists of records and what they lack ---------- */

/** Lists of records in the value, outermost only, each with its path. */
export function recordLists(value, at = []) {
  if (Array.isArray(value)) return value.length > 0 && value.every(isRecord) ? [{ path: at, list: value }] : [];
  if (!isRecord(value)) return [];
  return Object.entries(value).flatMap(([key, inner]) => recordLists(inner, [...at, key]));
}

export function describeList(list) {
  const n = list.length;
  const keys = [...new Set(list.flatMap((one) => Object.keys(one)))];
  const core = keys.filter((key) => list.every((one) => Object.hasOwn(one, key)));
  const types = Object.fromEntries(core.map((key) => [key, kindOf(list[0][key])]));
  const scalar = (key) => list.every((one) => ["string", "number"].includes(typeof one[key]));
  const unique =
    n >= 2
      ? core.filter((key) => scalar(key) && new Set(list.map((one) => one[key])).size === n)
      : core.filter((key) => /^(id|_id|uuid|key|slug)$|Id$/.test(key) && scalar(key));
  const kinds = [];
  for (const key of keys) {
    const values = list.filter((one) => typeof one[key] === "string").map((one) => one[key]);
    if (values.length < Math.ceil(n * 0.8)) continue;
    const distinct = new Set(values).size;
    if (distinct >= 2 && distinct < values.length && distinct <= Math.max(2, Math.ceil(n * 0.6))) kinds.push(key);
  }
  return { n, keys, core, types, unique, kinds };
}

function fits(record, shape) {
  for (const key of shape.core) {
    if (!Object.hasOwn(record, key)) return false;
    const want = shape.types[key];
    if (want !== kindOf(record[key]) && !(want === "null" || record[key] === null)) return false;
  }
  const keys = Object.keys(record);
  const shared = keys.filter((key) => shape.keys.includes(key)).length;
  return shared >= MIN_RECORD_KEYS && shared / keys.length >= KEY_OVERLAP;
}

/** What one list lacks that the app's code shows evidence of, and the project's own records that fit it. */
function listGaps(list, shape, code, gates, found) {
  const taken = new Map(shape.unique.map((key) => [key, new Set(list.map((one) => one[key]))]));
  const candidates = [];
  for (const one of found) {
    if (!fits(one.record, shape)) continue;
    if (shape.unique.some((key) => taken.get(key).has(one.record[key]))) continue;
    if (candidates.some((other) => shape.unique.some((key) => other.record[key] === one.record[key]))) continue;
    candidates.push(one);
  }
  const gaps = [];
  if (gates && shape.n === 1) gaps.push({ kind: "one", label: "a single record", covers: () => true });
  if (gates)
    for (const key of shape.kinds) {
      const counts = new Map();
      for (const one of list) if (typeof one[key] === "string") counts.set(one[key], (counts.get(one[key]) ?? 0) + 1);
      for (const [value, count] of [...counts].sort((a, b) => (a[0] < b[0] ? -1 : 1)))
        if (count === 1 && mentions(code, value))
          gaps.push({ kind: "kind", key, value, label: `one record with ${key} "${value}"`, covers: (record) => record[key] === value });
    }
  const fields = [...new Set(found.filter((one) => fits(one.record, shape)).flatMap((one) => Object.keys(one.record)))]
    .filter((key) => !shape.keys.includes(key) && readsField(code, key))
    .sort();
  for (const field of fields) gaps.push({ kind: "field", field, label: `no record with ${field}`, covers: (record) => filled(record[field]) });
  return { gaps, candidates, fields };
}

/** Fill the base from the project's own records: fewest records that close the most gaps, earliest first on a tie. */
export function fillSample(base, { code, found }) {
  const value = structuredClone(base);
  const gates = countGates(code);
  const added = [];
  const left = [];
  const shapes = [];
  for (const { path: at, list } of recordLists(value)) {
    const shape = describeList(list);
    const { gaps, candidates, fields } = listGaps(list, shape, code, gates, found);
    shapes.push({ path: at.join("."), core: [...shape.core].sort(), keys: [...shape.keys].sort(), kinds: [...shape.kinds].sort(), fields });
    let open = gaps;
    const pool = [...candidates];
    while (open.length > 0) {
      let best = null;
      let bestCount = 0;
      for (const one of pool) {
        const count = open.filter((gap) => gap.covers(one.record)).length;
        if (count > bestCount) {
          best = one;
          bestCount = count;
        }
      }
      if (!best) break;
      list.push(structuredClone(best.record));
      pool.splice(pool.indexOf(best), 1);
      added.push({ list: at.join("."), from: `${best.file}`, fills: open.filter((gap) => gap.covers(best.record)).map((gap) => gap.label) });
      open = open.filter((gap) => !gap.covers(best.record));
    }
    for (const gap of open) left.push(`${at.join(".") || "the list"}: ${gap.label}`);
  }
  return { value, added, left, shapes, gates };
}

/** The sample's own latest time, as a local ISO time for `clock`: epoch milliseconds and ISO times with a time part. */
export function sampleClock(value) {
  let latest = null;
  const visit = (one) => {
    if (typeof one === "number" && Number.isInteger(one) && one >= MS_MIN && one <= MS_MAX) latest = latest === null ? one : Math.max(latest, one);
    else if (typeof one === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(one)) {
      const ms = Date.parse(one);
      if (Number.isFinite(ms) && ms >= MS_MIN && ms <= MS_MAX) latest = latest === null ? ms : Math.max(latest, ms);
    } else if (Array.isArray(one)) one.forEach(visit);
    else if (isRecord(one)) Object.values(one).forEach(visit);
  };
  visit(value);
  if (latest === null) return null;
  const d = new Date(latest);
  const two = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}T${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`;
}

/* ---------- the kept files ---------- */

const safeName = (key) => key.replace(/[^\w.-]+/g, "-");
export const seedFileOf = (key) => `${SEEDS_DIR}/${safeName(key)}.json`;
export const recordFileOf = (seedRel) => seedRel.replace(/\.json$/, "") + ".sample.json";

/** The code side of the data shape: what the start check can recompute without running the base. */
export function codeShape({ code, found, fields }) {
  const records = found.map((one) => JSON.stringify(Object.entries(one.record).sort(([a], [b]) => (a < b ? -1 : 1)))).sort();
  return sha(JSON.stringify({ gates: countGates(code), reads: fields.filter((field) => readsField(code, field)), records }));
}

function readJson(file) {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

function writeSettings(root, change) {
  const file = path.join(root, "design-canvas", "settings.json");
  const settings = readJson(file) ?? {};
  change(settings);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(settings, null, 2) + "\n");
}

/**
 * Build or keep the sample for one storage key. Returns `{ status: "built" | "kept" | "theirs" | "no-base", seed, added, left,
 * clock, lines }`; never throws for a missing base.
 */
export function buildSample(root, { key, area = "local", from = null, base = null, again = false, theirs = null } = {}) {
  if (!key) throw new Error("--key names the storage key the app keeps its data under");
  if (!["local", "session"].includes(area)) throw new Error(`--area is local or session, not ${area}`);
  const lines = [];
  if (theirs) {
    const rel = posix(path.relative(root, path.resolve(root, theirs)));
    writeSettings(root, (settings) => {
      settings.storage = settings.storage ?? {};
      settings.storage[area] = { ...(settings.storage[area] ?? {}), [key]: { file: rel, theirs: true } };
    });
    lines.push(`sample: storage.${area} "${key}" plants ${rel} exactly as given (the reviewer's data, never filled or rebuilt)`);
    return { status: "theirs", seed: rel, added: [], left: [], clock: null, lines };
  }
  const seedRel = seedFileOf(key);
  const recordRel = recordFileOf(seedRel);
  const files = projectFiles(root);
  const code = appCode(root, files);
  const found = literalRecords(root, files);
  const kept = readJson(path.join(root, recordRel));
  const seedText = existsSync(path.join(root, seedRel)) ? readFileSync(path.join(root, seedRel), "utf8") : null;

  const picked = pickBase(root, { from: from ?? (base ? null : kept?.from?.command && !kept.from.picked ? kept.from.command : null), base: base ?? (from ? null : kept?.from?.file ?? null), files });
  if (picked.error) {
    lines.push(`sample: no base for "${key}": ${picked.error}`);
    lines.push("sample: nothing written; ask for the sample in the opening question round");
    return { status: "no-base", seed: null, added: [], left: [], clock: null, lines };
  }
  const result = fillSample(picked.value, { code, found });
  const fields = result.shapes.flatMap((one) => one.fields);
  const shape = {
    base: sha(JSON.stringify(result.shapes.map(({ path: at, core, keys, kinds }) => ({ path: at, core, keys, kinds })))),
    code: codeShape({ code, found, fields }),
  };
  const sameShape = kept && kept.shape?.base === shape.base && kept.shape?.code === shape.code && kept.area === area;
  const untouched = seedText !== null && kept && sha(seedText) === kept.seed;
  if (!again && sameShape && untouched) {
    lines.push(`sample: kept ${seedRel} (the app's data shape is unchanged since it was built)`);
    return { status: "kept", seed: seedRel, added: kept.added ?? [], left: kept.left ?? [], clock: kept.clock ?? null, lines };
  }

  const text = JSON.stringify(result.value);
  const clock = sampleClock(result.value);
  mkdirSync(path.join(root, SEEDS_DIR), { recursive: true });
  writeFileSync(path.join(root, seedRel), text);
  const record = { key, area, from: picked.source, shape, fields, seed: sha(text), clock, added: result.added, left: result.left };
  writeFileSync(path.join(root, recordRel), JSON.stringify(record, null, 2) + "\n");
  writeSettings(root, (settings) => {
    settings.storage = settings.storage ?? {};
    settings.storage[area] = { ...(settings.storage[area] ?? {}), [key]: { file: seedRel } };
    if (clock && (settings.clock === undefined || settings.clock === kept?.clock)) settings.clock = clock;
    else if (clock && settings.clock !== clock) lines.push(`sample: settings keep their own clock ${settings.clock} (the sample's latest time is ${clock})`);
  });
  const fromWords = picked.source.command ?? picked.source.file;
  lines.push(`sample: built ${seedRel} from ${fromWords}${kept ? (untouched ? " again (the app's data shape changed)" : " again") : ""}`);
  for (const one of result.added) lines.push(`sample: added a record to ${one.list} from ${one.from}: ${one.fills.join(", ")}`);
  for (const one of result.left) lines.push(`sample: the project's files cannot fill ${one}`);
  if (clock) lines.push(`sample: clock ${clock}, the sample's own latest time`);
  return { status: "built", seed: seedRel, added: result.added, left: result.left, clock, lines };
}

/**
 * The start check: each planted file in design-canvas/seeds/ (project-wide `storage`) must be this tool's, unchanged, for the
 * app's current data shape, or marked as the reviewer's. `settings` is loadSettings' answer (absolute file paths).
 */
export function sampleProblems(root, settings) {
  const problems = [];
  let evidence = null;
  for (const area of ["local", "session"]) {
    for (const [key, value] of Object.entries(settings?.storage?.[area] ?? {})) {
      if (!isRecord(value) || typeof value.file !== "string" || value.theirs) continue;
      const rel = posix(path.relative(root, path.resolve(root, value.file)));
      if (!rel.startsWith(`${SEEDS_DIR}/`)) continue;
      const fix = `node ${TOOL_FILE} --key ${JSON.stringify(key)}${area === "session" ? " --area session" : ""}`;
      const record = readJson(path.join(root, recordFileOf(rel)));
      if (!record) {
        problems.push(`storage.${area} "${key}" plants ${rel}, which sample.mjs did not build: run ${fix} (data the reviewer gave is marked theirs with --theirs <file>)`);
        continue;
      }
      let text = null;
      try {
        text = readFileSync(path.join(root, rel), "utf8");
      } catch {
        /* named below */
      }
      if (text === null || sha(text) !== record.seed) {
        problems.push(`${rel} was changed after sample.mjs built it: run ${fix} --again`);
        continue;
      }
      if (!evidence) {
        const files = projectFiles(root);
        evidence = { code: appCode(root, files), found: literalRecords(root, files) };
      }
      if (codeShape({ ...evidence, fields: record.fields ?? [] }) !== record.shape?.code)
        problems.push(`the app's data shape changed since ${rel} was built: run ${fix}`);
    }
  }
  return problems;
}

/* ---------- command line ---------- */

if (process.argv[1] && path.resolve(process.argv[1]) === TOOL_FILE) {
  const argv = process.argv.slice(2);
  const argOf = (name) => {
    const at = argv.indexOf(`--${name}`);
    return at === -1 ? null : (argv[at + 1] ?? null);
  };
  const { root } = projectFrom();
  try {
    const done = buildSample(root, {
      key: argOf("key"),
      area: argOf("area") ?? "local",
      from: argOf("from"),
      base: argOf("base"),
      theirs: argOf("theirs"),
      again: argv.includes("--again"),
    });
    for (const line of done.lines) console.log(line);
    process.exit(done.status === "no-base" ? 3 : 0);
  } catch (error) {
    console.error(`sample: ${error.message}`);
    process.exit(2);
  }
}
