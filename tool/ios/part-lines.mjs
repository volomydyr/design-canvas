/**
 * design-canvas: where the iPhone app's Design System parts sit on a screen. Each candidate part's body is wrapped by two local
 * lines in the part's own Swift file, kept out of every commit by the overlay (tool/overlay.mjs) as the explorer's CanvasSlot
 * lines are:
 *
 *   var body: some View {
 *       DesignCanvasPart("RecordCardView") { // design-canvas:local
 *       ...the body as the team wrote it...
 *       } // design-canvas:local
 *   }
 *
 * The runtime's `DesignCanvasPart` (stubs/ios/DesignCanvas.swift) draws the body as written and, when the canvas launched the
 * app, keeps the part's box on screen; the driver reads those boxes after each screen picture (`drew` in drivers/xcuitest.mjs).
 * A SwiftUI view's `body`, a style's `makeBody(configuration:)` and a modifier's `body(content:)` are wrapped; a UIKit part needs
 * no line (the runtime knows it by its class).
 *
 *   partLines(text, name)        the file with the part's two lines, `{ text, why }`; the same text when they are there already,
 *                                null text with `why` when the part's body cannot take them (written on one line, not found)
 *   withoutPartLines(text, keep) the file without the part lines of every part not in `keep` (a Set of names)
 *   markedParts(text)            the parts a file's lines wrap
 *   markParts({ root, parts })   the lines written for exactly these parts (`[{ file, part, kind }]`), and taken out of every
 *                                other file the canvas wrapped before; the record of what is wrapped is kept in
 *                                design-canvas/generated/ios/marked-parts.json (`MARKED_FILE`), whose hash a screen picture
 *                                records (`markedHash`). Returns `{ written, removed, marked, refused }`.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { codeOf } from "../lang/raw-controls.mjs";
import { matchClose } from "../lang/swift.mjs";

export const MARK = "design-canvas:local";
/** What the canvas has wrapped, under design-canvas/. */
export const MARKED_FILE = "generated/ios/marked-parts.json";
const OVERLAY = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "overlay.mjs");

const OPEN_LINE = /^\s*DesignCanvasPart\("([^"\\]+)"\)\s*\{\s*\/\/\s*design-canvas:local\s*$/;
const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** The declaration that opens a part's body, by the part's kind: a view's body, a style's makeBody, a modifier's body(content:). */
const BODIES = [
  /\bvar\s+body\s*:\s*some\s+View\s*\{\s*$/,
  /\bfunc\s+makeBody\s*\(\s*configuration\s*:[^)]*\)\s*->\s*some\s+View\s*\{\s*$/,
  /\bfunc\s+body\s*\(\s*content\s*:[^)]*\)\s*->\s*some\s+View\s*\{\s*$/,
];

const lineStarts = (text) => {
  const out = [0];
  for (let at = 0; at < text.length; at += 1) if (text[at] === "\n") out.push(at + 1);
  return out;
};
const lineAt = (starts, offset) => {
  let low = 0;
  let high = starts.length - 1;
  while (low < high) {
    const mid = (low + high + 1) >> 1;
    if (starts[mid] <= offset) low = mid;
    else high = mid - 1;
  }
  return low;
};
const indentOf = (line) => /^\s*/.exec(line)[0];

/** The part's body in a file: the line that opens it and the line that closes it (0-based), or `{ why }`. */
function bodyOf(text, name) {
  const code = codeOf(text);
  const lines = text.split("\n");
  const codeLines = code.split("\n");
  const starts = lineStarts(code);
  const head = new RegExp(`\\b(?:struct|class|final\\s+class|extension)\\s+${escape(name)}\\b[^{]*\\{`, "g");
  for (const hit of code.matchAll(head)) {
    const open = hit.index + hit[0].length - 1;
    const close = matchClose(code, open);
    if (close < 0) continue;
    /* The body declared right inside the type, not in a type nested in it. */
    let depth = 0;
    for (let at = open + 1; at < close; at += 1) {
      const c = code[at];
      if (c === "{") {
        if (depth === 0) {
          const row = lineAt(starts, at);
          const column = at - starts[row];
          if (BODIES.some((one) => one.test(codeLines[row].slice(0, column + 1)))) {
            const end = matchClose(code, at);
            if (end < 0) return { why: `${name}'s body does not close` };
            const endRow = lineAt(starts, end);
            if (endRow === row || codeLines[row].slice(column + 1).trim() !== "")
              return { why: `${name}'s body is written on one line, so no line can be put around it` };
            if (codeLines[endRow].trim() !== "}") return { why: `${name}'s body ends on a line with other code, so no line can be put around it` };
            return { open: row, close: endRow, lines };
          }
        }
        depth += 1;
      } else if (c === "}") depth -= 1;
    }
  }
  return { why: `no body of ${name} was found in its file (a view's body, a style's makeBody or a modifier's body(content:))` };
}

/** The part lines a file holds: `[{ name, open, close }]`, 0-based line numbers of each pair. */
function pairsOf(text) {
  const code = codeOf(text);
  const lines = text.split("\n");
  const starts = lineStarts(code);
  const out = [];
  lines.forEach((line, row) => {
    const hit = OPEN_LINE.exec(line);
    if (!hit) return;
    const brace = starts[row] + line.indexOf("{");
    const end = matchClose(code, brace);
    const close = end < 0 ? -1 : lineAt(starts, end);
    if (close > row && lines[close].includes(MARK) && lines[close].trim().startsWith("}")) out.push({ name: hit[1], open: row, close });
  });
  return out;
}

export const markedParts = (text) => [...new Set(pairsOf(text).map((one) => one.name))];

/** The file with the part's two lines (see the header). */
export function partLines(text, name) {
  if (pairsOf(text).some((one) => one.name === name)) return { text };
  const body = bodyOf(text, name);
  if (body.why) return { text: null, why: body.why };
  const { lines, open, close } = body;
  const inner = lines.slice(open + 1, close).find((line) => line.trim() !== "");
  const indent = inner ? indentOf(inner) : `${indentOf(lines[open])}    `;
  const next = [...lines.slice(0, open + 1), `${indent}DesignCanvasPart("${name}") { // ${MARK}`, ...lines.slice(open + 1, close), `${indent}} // ${MARK}`, ...lines.slice(close)];
  return { text: next.join("\n") };
}

/** The file without the part lines of the parts not kept. */
export function withoutPartLines(text, keep = new Set()) {
  const drop = new Set();
  for (const one of pairsOf(text)) if (!keep.has(one.name)) drop.add(one.open).add(one.close);
  if (drop.size === 0) return text;
  return text
    .split("\n")
    .filter((_, row) => !drop.has(row))
    .join("\n");
}

const readJson = (file) => {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return null;
  }
};

/** The hash of what is wrapped now, which each screen picture records so a run knows which pictures were taken before. */
export function markedHash(canvasDir) {
  const record = readJson(path.join(canvasDir, MARKED_FILE));
  if (!record) return null;
  return createHash("sha256").update(JSON.stringify((record.parts ?? []).map((one) => `${one.file}#${one.part}`).sort())).digest("hex").slice(0, 12);
}

/** The overlay told about the files: new ones registered, emptied ones released (a project outside git has no overlay). */
function tellOverlay(root, { touched, emptied }) {
  if (touched.length === 0 && emptied.length === 0) return;
  const run = (args) => spawnSync(process.execPath, [OVERLAY, ...args], { cwd: root, encoding: "utf8" });
  if (touched.length > 0) run(["sync"]);
  for (const file of emptied) run(["release", file]);
}

/**
 * The lines written for exactly `parts` (`[{ file, part, kind }]`, project paths), taken out of the files the canvas wrapped
 * before for parts no longer named (see the header). A UIKit part gets none. `overlay: false` leaves the overlay alone (tests).
 */
export function markParts({ root, canvasDir = path.join(root, "design-canvas"), parts, overlay = true }) {
  const recordFile = path.join(canvasDir, MARKED_FILE);
  const before = readJson(recordFile)?.parts ?? [];
  const wanted = parts.filter((one) => one.kind !== "uikit");
  const byFile = new Map();
  for (const one of wanted) (byFile.get(one.file) ?? byFile.set(one.file, []).get(one.file)).push(one.part);
  for (const one of before) if (!byFile.has(one.file)) byFile.set(one.file, []);
  const written = [];
  const removed = [];
  const refused = [];
  const marked = [];
  const touched = [];
  const emptied = [];
  for (const [file, names] of byFile) {
    const full = path.join(root, file);
    if (!existsSync(full)) continue;
    const was = readFileSync(full, "utf8");
    let text = withoutPartLines(was, new Set(names));
    for (const name of names) {
      const got = partLines(text, name);
      if (got.text === null) {
        refused.push({ file, part: name, why: got.why });
        continue;
      }
      text = got.text;
      marked.push({ file, part: name });
    }
    if (text === was) continue;
    writeFileSync(full, text);
    const left = markedParts(text);
    if (markedParts(was).some((name) => !left.includes(name))) removed.push(file);
    if (left.length > 0) {
      written.push(file);
      touched.push(file);
    } else if (!text.includes(MARK)) emptied.push(file);
  }
  mkdirSync(path.dirname(recordFile), { recursive: true });
  const next = `${JSON.stringify({ parts: marked.sort((a, b) => a.file.localeCompare(b.file) || a.part.localeCompare(b.part)) }, null, 2)}\n`;
  if (readJson(recordFile) === null || readFileSync(recordFile, "utf8") !== next) writeFileSync(recordFile, next);
  if (overlay) tellOverlay(root, { touched, emptied });
  return { written, removed, marked, refused };
}
