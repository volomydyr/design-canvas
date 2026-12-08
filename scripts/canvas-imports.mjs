/**
 * design-canvas: the canvas files that canvas lines in app files import.
 *
 * An app file may keep a local line (`design-canvas:local`, one line or inside a begin ... end block) that imports a file in the
 * project's design-canvas/ folder, such as the exploration slot. When that file is gone (the canvas folder was removed and installed
 * anew), the app no longer compiles and every page fails. `canvasImportPlan` finds each such import that does not resolve the way a
 * bundler resolves it, and splits them into the files the skill writes itself (with the canvas files those import in turn) and the
 * ones it cannot write. The installer writes the first and lists the second; `check-install.mjs` fails on both.
 *
 * The scan is one `git grep` for the marker, limited to the project folder, so only files that hold local lines are read.
 */
import { spawnSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import path from "node:path";

import { MARK, strip } from "../tool/overlay.mjs";
import { installPlanOf, kitOf } from "./in-project.mjs";

/* What a bundler tries after a path written without its extension, then as a folder's index file. */
const EXTENSIONS = [".ts", ".tsx", ".js", ".jsx", ".mjs"];
/* `import ... from "x"`, `export ... from "x"`, `import "x"`, `import("x")` and `require("x")`. */
const SPECIFIERS = [/\bfrom\s*["']([^"']+)["']/g, /\bimport\s*["']([^"']+)["']/g, /\bimport\s*\(\s*["']([^"']+)["']\s*\)/g, /\brequire\s*\(\s*["']([^"']+)["']\s*\)/g];
/* Larger files are generated output, not files that hold canvas lines. */
const MAX_BYTES = 2 * 1024 * 1024;

const posix = (rel) => rel.split(path.sep).join("/");
const isFile = (at) => {
  try {
    return statSync(at).isFile();
  } catch {
    return false;
  }
};

/** The relative specifiers a piece of code imports or requires. */
export function specifiersOf(text) {
  const found = new Set();
  for (const re of SPECIFIERS) for (const match of text.matchAll(re)) if (match[1].startsWith(".")) found.add(match[1]);
  return [...found];
}

/** The candidates a bundler tries for an import of `base` (an absolute path): itself, each extension, then a folder's index file. */
const candidates = (base) => [base, ...EXTENSIONS.map((ext) => `${base}${ext}`), ...EXTENSIONS.map((ext) => path.join(base, `index${ext}`))];

/** The file an import of `base` (an absolute path) resolves to on disk, or null. */
export const resolveOnDisk = (base) => candidates(base).find(isFile) ?? null;

/** The project's files outside the canvas folders that hold the marker, relative to `target`. */
function filesWithLocalLines(target) {
  const inGit = spawnSync("git", ["-C", target, "rev-parse", "--is-inside-work-tree"], { encoding: "utf8" });
  const mode = inGit.status === 0 && inGit.stdout.trim() === "true" ? ["--untracked"] : ["--no-index", "--exclude-standard"];
  const run = spawnSync(
    "git",
    ["-C", target, "grep", ...mode, "-l", "-z", "-I", "-F", "-e", MARK, "--", ".", ":(exclude)node_modules", ":(exclude)*/node_modules/*", ":(exclude)design-canvas"],
    { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
  );
  if (run.status !== 0) return [];
  return run.stdout.split("\0").filter((file) => file && !file.split("/").slice(0, -1).includes("design-canvas"));
}

/**
 * Every canvas line in the project's app files that imports a path inside `<target>/design-canvas/` that does not resolve:
 * `[{ at, wanted }]`, `at` the app file and line (`src/page.tsx:3`), `wanted` the canvas path the import names, relative to the
 * project, as written (no extension added).
 */
export function missingCanvasImports(target) {
  const canvas = path.join(target, "design-canvas") + path.sep;
  const out = [];
  for (const file of filesWithLocalLines(target)) {
    const absolute = path.join(target, file);
    let text;
    try {
      if (statSync(absolute).size > MAX_BYTES) continue;
      text = readFileSync(absolute, "utf8");
    } catch {
      continue;
    }
    const { lines, overlay } = strip(text);
    lines.forEach((line, at) => {
      if (!overlay[at]) return;
      for (const spec of specifiersOf(line)) {
        const base = path.resolve(path.dirname(absolute), spec);
        if (!base.startsWith(canvas) || resolveOnDisk(base)) continue;
        out.push({ at: `${posix(file)}:${at + 1}`, wanted: posix(path.relative(target, base)) });
      }
    });
  }
  return out;
}

/* The canvas files the installer writes from its own stubs, for a project without an adapter's install plan (Next), by project path. */
const OWN_FILES = [
  { path: "design-canvas/project/flows.ts", from: "stubs/project-flows.starter.ts" },
  { path: "design-canvas/project/states.ts", from: "stubs/project-states.starter.ts" },
  { path: "design-canvas/project/system.tsx", from: "stubs/project-system.starter.tsx" },
  { path: "design-canvas/project/canvas-slot.tsx", from: "stubs/project-canvas-slot.tsx" },
  { path: "design-canvas/project/canvas-state-pin.tsx", from: "stubs/project-canvas-state-pin.tsx" },
  { path: "design-canvas/generated/explore.tsx", from: "stubs/generated-explore.starter.tsx" },
  { path: "design-canvas/generated/system-frame.tsx", from: "stubs/generated-system-frame.starter.tsx" },
];

/**
 * Every canvas file the skill writes into this project, `[{ path, text | from }]` with `from` absolute: with an adapter's install plan
 * (`plan`, as the caller read it), the files under design-canvas/ that plan gives once every piece is needed; without one, the
 * installer's own stubs. The kit is in both.
 */
async function writableFiles(target, skill, { plan, declarations }) {
  const kit = kitOf(target, { kit: plan?.kit ?? undefined }).map((name) => ({ path: `design-canvas/core/${name}`, from: path.join(skill, "core", name) }));
  if (!plan) return [...OWN_FILES.map((file) => ({ ...file, from: path.join(skill, file.from) })), ...kit];
  const every = await installPlanOf(target, skill, { needs: { pin: true, specimen: true, explore: true }, declarations });
  const files = (every.plan ?? plan).files.filter((file) => file.path.startsWith("design-canvas/") && file.link === undefined);
  return [...files.map(({ path: rel, text, from }) => ({ path: rel, text, from })), ...kit];
}

/**
 * What the canvas lines' missing imports need: `{ restore, unknown }`. `restore` lists the files the skill writes back, each
 * `{ path, text | from, by }` (`by` the app line or the canvas file that imports it), the canvas files those import in turn
 * included; `unknown` lists `{ at, wanted }` for each import of a canvas file the skill does not write. Nothing is written here.
 * With no missing import (every run but the one after a canvas folder was removed) the plan is not read at all.
 */
export async function canvasImportPlan(target, skill, { plan = null, declarations = null } = {}) {
  const missing = missingCanvasImports(target);
  if (missing.length === 0) return { restore: [], unknown: [] };
  const files = await writableFiles(target, skill, { plan, declarations });
  const byPath = new Map(files.map((file) => [file.path, file]));
  const canvas = path.join(target, "design-canvas") + path.sep;
  const restore = [];
  const unknown = [];
  /* The same import named on several lines is reported once per line, and written back once. */
  const chosen = new Set();
  /* A canvas path resolves once it is on disk or about to be written back. */
  const find = (base) => {
    if (resolveOnDisk(base)) return "there";
    return candidates(base).map((one) => posix(path.relative(target, one))).find((rel) => chosen.has(rel) || byPath.has(rel)) ?? null;
  };
  const queue = missing.map((one) => ({ ...one, base: path.join(target, one.wanted), direct: true }));
  while (queue.length > 0) {
    const one = queue.shift();
    const found = find(one.base);
    if (found === "there" || chosen.has(found)) continue;
    /* A canvas file's own import the skill does not write is that file's business (a registry a later step generates, for one). */
    if (!found) {
      if (one.direct) unknown.push({ at: one.at, wanted: one.wanted });
      continue;
    }
    const file = byPath.get(found);
    chosen.add(found);
    restore.push({ ...file, by: one.at });
    let text = file.text;
    if (text === undefined) {
      try {
        text = readFileSync(file.from, "utf8");
      } catch {
        text = "";
      }
    }
    const destination = path.join(target, found);
    for (const spec of specifiersOf(text)) {
      const base = path.resolve(path.dirname(destination), spec);
      if (base.startsWith(canvas)) queue.push({ at: found, wanted: posix(path.relative(target, base)), base });
    }
  }
  return { restore, unknown };
}

/** The one line that names a canvas import the skill cannot write back, as the installer lists it and the check fails on it. */
export const unknownImportLine = ({ at, wanted }) =>
  `${at} is a canvas line (${MARK}) that imports ${wanted}, which does not exist and is not a file the skill writes, so the app cannot compile that file: put the file back, or remove the canvas lines that use it`;

/** The check's line for a missing canvas file the installer writes back. */
export const restorableImportLine = ({ by, path: rel }) =>
  `${rel} is missing and ${by} imports it, so the app cannot compile that file: run install-canvas.mjs, which writes it back`;
