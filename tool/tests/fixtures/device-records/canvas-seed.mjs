/**
 * The phone fixtures' canvas seed (`android-compose/.canvas-seed/`, `flutter-app/.canvas-seed/`): what a canvas session writes
 * into the app after the install, kept beside the app so a test can lay it into a copy. The fixture's own files never carry it,
 * since every line of it is local to a working copy and never committed.
 *
 *   copyApp(fixture, to)                     the app as its team has it: every file but the seed
 *   laySeed(fixture, root, { importLine })   the seed's project files into design-canvas/project/, then its local lines into the
 *                                            app's files; `importLine` is the slot's import (Flutter's names a machine path), put
 *                                            after the file's last import. Returns `{ files, wrapped }`
 *   seedOf(fixture)                          the seed's local-lines.json
 *   slotLineAfter(fixture, wrap, { importLine })   the line the slotted element sits on once the seed's lines are in
 *
 * The seed folder starts with a dot so neither the app's build nor the canvas's source readers (which skip hidden folders) take
 * its Kotlin or Dart files for the app's own.
 */
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";

export const SEED = ".canvas-seed";

/** The seed's local-lines.json: `{ note, wrap: [{ file, line, before, after, import? }] }`. */
export const seedOf = (fixture) => JSON.parse(readFileSync(path.join(fixture, SEED, "local-lines.json"), "utf8"));

/** The app as its team has it: the fixture copied to `to` without the seed. */
export function copyApp(fixture, to) {
  mkdirSync(to, { recursive: true });
  for (const name of readdirSync(fixture)) if (name !== SEED) cpSync(path.join(fixture, name), path.join(to, name), { recursive: true });
  return to;
}

/** The index of the line after a file's last import, or 0 when it has none. */
function afterImports(lines) {
  let last = -1;
  lines.forEach((line, at) => {
    if (/^import\s/.test(line)) last = at;
  });
  return last + 1;
}

/** The lines of `text` with one wrap applied: `before` above the element's line, `after` below it, the import after the last import. */
function wrapped(text, wrap, importLine) {
  const lines = text.split("\n");
  const at = lines.indexOf(wrap.line);
  if (at < 0) throw new Error(`the seed wraps a line ${wrap.file} does not have: ${wrap.line.trim()}`);
  if (lines.indexOf(wrap.line, at + 1) >= 0) throw new Error(`the seed wraps a line ${wrap.file} has twice: ${wrap.line.trim()}`);
  lines.splice(at + 1, 0, wrap.after);
  lines.splice(at, 0, wrap.before);
  if (wrap.import) {
    if (!importLine) throw new Error(`the seed's slot in ${wrap.file} needs its import line, which only the platform's adapter can write`);
    lines.splice(afterImports(lines), 0, importLine);
  }
  return lines;
}

/** The 1-based line the slotted element sits on once the wrap is in. */
export function slotLineAfter(fixture, wrap, { importLine = null } = {}) {
  const lines = wrapped(readFileSync(path.join(fixture, wrap.file), "utf8"), wrap, importLine ?? (wrap.import ? "import 'x';" : null));
  return lines.indexOf(wrap.line) + 1;
}

/** Every file under `dir`, as paths relative to it. */
function filesUnder(dir, rel = "") {
  const out = [];
  for (const one of readdirSync(path.join(dir, rel), { withFileTypes: true })) {
    const at = rel ? `${rel}/${one.name}` : one.name;
    if (one.isDirectory()) out.push(...filesUnder(dir, at));
    else out.push(at);
  }
  return out;
}

/**
 * The seed laid into a copy of the app whose canvas is installed: its project files written over design-canvas/project/ (a
 * starter the install wrote is replaced), then each local line put into the app's file. Returns the project files written and
 * the app files changed.
 */
export function laySeed(fixture, root, { importLine = null } = {}) {
  const from = path.join(fixture, SEED, "project");
  const files = [];
  for (const rel of filesUnder(from)) {
    const to = path.join(root, "design-canvas", "project", rel);
    mkdirSync(path.dirname(to), { recursive: true });
    cpSync(path.join(from, rel), to);
    files.push(`design-canvas/project/${rel}`);
  }
  const changed = [];
  for (const wrap of seedOf(fixture).wrap) {
    const file = path.join(root, wrap.file);
    if (!existsSync(file)) throw new Error(`the seed wraps ${wrap.file}, which the copy does not have`);
    writeFileSync(file, wrapped(readFileSync(file, "utf8"), wrap, importLine).join("\n"));
    changed.push(wrap.file);
  }
  return { files, wrapped: changed };
}
