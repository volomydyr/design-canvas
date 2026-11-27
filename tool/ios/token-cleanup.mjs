#!/usr/bin/env node
/**
 * design-canvas: what the iPhone app's design code shows to clean up, added to the Cleanup tab beside the parts' items
 * (generated/cleanup.json, written by components.mjs audit). Read from the code, never guessed from a name alone:
 *
 *   names    one token declared twice (`DesignTokens.red600` and `extension Color { static let red600 = DesignTokens.red600 }`)
 *   alike    two tokens of one kind with the same value under different names (neutral50 and peach50 both 0.96, 0.93, 0.92),
 *            and two colors so close a person cannot tell them apart
 *   unused   a base token no Swift file of the app names outside its declaration
 *   copies   a color, font or size written by hand in a view instead of a token (`Color(red:`, `.font(.system(size:`)
 *
 * Each item has the existing item shape (`{ id, kind, title, suggestion, pictures, screens, files }`), its pictures the token
 * cells on the Design System tab (`_system/<set>/<cell>.png`), its id starting "tokens-" so a later run replaces exactly these.
 * An item kept as it is (project/cleanup-kept.json) is not offered again, as the parts' items are not.
 *
 *   node <skill>/tool/ios/token-cleanup.mjs [--project <dir>]
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { codeOf } from "../lang/raw-controls.mjs";
import { swiftFiles } from "../lang/swift.mjs";
import { shownTokenItems } from "../cleanup.mjs";
import { compiledFilter, swiftCatalog, swiftTokens } from "./catalog.mjs";

const idFor = (...parts) => `tokens-${parts[0]}-${createHash("sha256").update(parts.join("\n")).digest("hex").slice(0, 10)}`;
const readJson = (file) => {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return null;
  }
};
const readText = (file) => {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return null;
  }
};
/** How many items of each kind at most: a long list is read by its first few. */
const MOST = 12;
/** Two colors closer than this (summed over red, green and blue, 0 to 255 each) look the same. */
const NEAR = 6;

/** A color token's red, green and blue (0 to 255) from its code, when the code writes them. */
export function rgbOf(value) {
  const parts = /Color\s*\(\s*red:\s*([\d.]+)\s*,\s*green:\s*([\d.]+)\s*,\s*blue:\s*([\d.]+)/.exec(String(value ?? ""));
  if (parts) return parts.slice(1, 4).map((one) => Math.round(Number(one) * 255));
  const hex = /(?:hex:\s*|0x|#)([0-9a-fA-F]{6})\b/.exec(String(value ?? ""));
  return hex ? [0, 2, 4].map((at) => parseInt(hex[1].slice(at, at + 2), 16)) : null;
}

/**
 * The items (see the header): `tokens` from ios/catalog.mjs `swiftTokens` (with its `duplicates`), `cellOf(token)` the token's
 * picture on the tab or null, `sources` the app's Swift files as `{ file, text }`.
 */
export function tokenItems({ tokens, duplicates = [], cellOf = () => null, sources = [] }) {
  const items = [];
  const pictures = (list) => list.map(cellOf).filter(Boolean);
  for (const one of duplicates.slice(0, MOST)) {
    const token = tokens.find((each) => each.ref === one.token);
    items.push({
      id: idFor("names", one.token, one.again),
      kind: "names",
      title: `${one.token} is declared twice: again as ${one.again}`,
      suggestion: `Keep ${one.token} and use it where ${one.again} is used, then remove ${one.again}`,
      pictures: pictures(token ? [token] : []),
      screens: [],
      files: [...new Set([token?.file, one.file].filter(Boolean))],
    });
  }
  /* The same value under two names, base tokens only (an alias names another token on purpose). */
  const base = tokens.filter((one) => !one.alias && !one.textColor);
  const byValue = new Map();
  for (const one of base) {
    const key = `${one.group}\n${one.group === "Colors" ? (rgbOf(one.value)?.join(",") ?? one.value) : one.value}`;
    (byValue.get(key) ?? byValue.set(key, []).get(key)).push(one);
  }
  let alike = 0;
  for (const [key, list] of byValue) {
    if (list.length < 2 || alike >= MOST || /^(?:computed|\d+(?:\.\d+)?)$/.test(key.split("\n")[1]) && list[0].group !== "Colors") continue;
    alike += 1;
    const names = list.map((one) => one.name);
    items.push({
      id: idFor("alike", ...list.map((one) => one.ref)),
      kind: "alike",
      title: `${names.join(" and ")} are the same ${list[0].group === "Colors" ? "color" : list[0].group.toLowerCase().replace(/s$/, "")}`,
      suggestion: `Keep one name for it and use that one wherever the others are used`,
      pictures: pictures(list),
      screens: [],
      files: [...new Set(list.map((one) => one.file))],
    });
  }
  /* Colors so close a person cannot tell them apart. */
  const colors = base.filter((one) => one.group === "Colors").map((one) => ({ one, rgb: rgbOf(one.value) })).filter((each) => each.rgb);
  for (let a = 0; a < colors.length && alike < MOST; a += 1)
    for (let b = a + 1; b < colors.length && alike < MOST; b += 1) {
      const distance = colors[a].rgb.reduce((n, value, at) => n + Math.abs(value - colors[b].rgb[at]), 0);
      if (distance === 0 || distance > NEAR) continue;
      alike += 1;
      items.push({
        id: idFor("alike", colors[a].one.ref, colors[b].one.ref, "near"),
        kind: "alike",
        title: `${colors[a].one.name} and ${colors[b].one.name} are almost the same color`,
        suggestion: "Keep one of them and use it for both: the difference cannot be seen",
        pictures: pictures([colors[a].one, colors[b].one]),
        screens: [],
        files: [...new Set([colors[a].one.file, colors[b].one.file])],
      });
    }
  /* A base token no file names outside its own declaration. */
  const code = sources.map((one) => ({ file: one.file, code: codeOf(one.text) }));
  const unused = base.filter((one) => {
    const pattern = new RegExp(`\\.${one.name}\\b`, "g");
    let count = 0;
    for (const each of code) count += (each.code.match(pattern) ?? []).length;
    return count === 0;
  });
  if (unused.length > 0)
    items.push({
      id: idFor("unused", ...unused.map((one) => one.ref)),
      kind: "unused",
      title: `${unused.length} token${unused.length === 1 ? "" : "s"} nothing in the app uses`,
      suggestion: "Remove them, or use them where the app writes the same value by hand",
      pictures: pictures(unused.slice(0, 8)),
      screens: [],
      files: [...new Set(unused.map((one) => one.file))],
    });
  /* Values written by hand in views, outside the design files. */
  const designFiles = new Set(tokens.map((one) => one.file));
  const handWritten = [
    { what: "colors", pattern: /(?<![\w.])Color\s*\(\s*(?:red|hex|white|\.sRGB)[^)]*\)|(?<![\w.])Color\.(?:black|white|red|blue|green|gray|orange|yellow|pink|purple)\b/g },
    { what: "fonts", pattern: /\.font\s*\(\s*\.system\s*\(\s*size:/g },
  ];
  for (const { what, pattern } of handWritten) {
    const found = code.filter((each) => !designFiles.has(each.file) && !each.file.startsWith("design-canvas/")).map((each) => ({ file: each.file, n: (each.code.match(pattern) ?? []).length, code: each.code })).filter((each) => each.n > 0);
    const uses = found.flatMap((each) => [...each.code.matchAll(pattern)].map((m) => ({ file: each.file, line: each.code.slice(0, m.index).split("\n").length, text: m[0], value: m[0] })));
    const total = found.reduce((n, each) => n + each.n, 0);
    if (total === 0) continue;
    found.sort((a, b) => b.n - a.n);
    items.push({
      id: idFor("copies", what, ...found.map((each) => each.file)),
      kind: "copies",
      title: `${total} ${total === 1 ? what.replace(/s$/, "") : what} written by hand in ${found.length} view file${found.length === 1 ? "" : "s"} instead of a token`,
      suggestion: "Use the design tokens for them",
      pictures: [],
      screens: [],
      files: found.map((each) => each.file),
      uses,
    });
  }
  return items;
}

/** A token as the shared item shape names it (docs: cleanup-token-fields). */
const KIND_WORDS = { Colors: "color", Type: "font", "Text styles": "type", Spacing: "spacing", "Corner radius": "radius", Sizes: "size", Motion: "motion" };
const shapeToken = (one) => ({ name: one.ref ?? one.name, value: one.value, kind: KIND_WORDS[one.group] ?? "size", file: one.file, line: null });
const FINDINGS = { names: "defined-twice", alike: "same-value", unused: "unused", copies: "hard-coded" };

/**
 * The items in the shape the web side writes too: `kind: "tokens"`, its `finding`, the `tokens` it is about, the places a value
 * is written by hand (`uses`), and no pictures (the page draws each token from its value).
 */
export function tokenFindings({ tokens, duplicates = [], sources = [] }) {
  const byRef = new Map(tokens.map((one) => [one.ref, one]));
  return tokenItems({ tokens, duplicates, sources, cellOf: (one) => one }).map((item) => {
    const listed = (item.pictures ?? []).map((one) => byRef.get(one.ref) ?? one);
    const twice = item.kind === "names" ? duplicates.find((one) => item.title.startsWith(one.token)) : null;
    const extra = twice ? [{ name: twice.again, value: twice.value, kind: KIND_WORDS[listed[0]?.group] ?? "size", file: twice.file, line: null }] : [];
    return {
      id: item.id,
      kind: "tokens",
      finding: / almost /.test(item.title) ? "near-duplicate" : FINDINGS[item.kind],
      title: item.title,
      suggestion: item.suggestion,
      tokens: [...listed.map(shapeToken), ...extra],
      uses: item.kind === "copies" ? item.uses ?? [] : [],
      pictures: [],
      screens: [],
      files: item.files,
    };
  });
}

/** The items written into generated/cleanup.json beside the parts' items, earlier token items replaced. Returns how many. */
export function writeTokenItems({ root, canvasDir = path.join(root, "design-canvas"), settings = {} }) {
  const file = path.join(canvasDir, "generated", "cleanup.json");
  const cleanup = readJson(file) ?? { builtAt: new Date().toISOString(), items: [], kept: 0 };
  const kept = readJson(path.join(canvasDir, "project", "cleanup-kept.json")) ?? {};
  const compiled = compiledFilter(root, settings);
  const catalog = swiftCatalog(root, { components: {} }, { settings, canvasDir, compiled });
  const { tokens, duplicates } = swiftTokens(root, { settings, compiled, partNames: new Set(catalog.parts.map((one) => one.name)) });
  const manifest = readJson(path.join(canvasDir, "shots", "_system", "manifest.json"));
  const cellOf = (token) => {
    for (const set of manifest?.sets ?? []) {
      if (set.kind !== "tokens") continue;
      for (const block of set.blocks ?? [])
        for (const [key, cell] of Object.entries(block.cells ?? {}))
          if (key.split("/")[1] === token.id) return { src: `_system/${set.id}/${key.replace(/\//g, "--")}.png`, set: set.id, cell: key, hash: cell.hash, w: cell.w, h: cell.h, caption: token.name };
    }
    return null;
  };
  const sources = swiftFiles(root).files.filter((one) => !compiled || compiled(one)).map((one) => ({ file: one, text: readText(path.join(root, one)) ?? "" }));
  void cellOf;
  const items = shownTokenItems(tokenFindings({ tokens, duplicates, sources })).filter((item) => !kept[item.id]);
  const next = { ...cleanup, items: [...(cleanup.items ?? []).filter((item) => !String(item.id).startsWith("tokens-")), ...items] };
  writeFileSync(file, `${JSON.stringify(next, null, 2)}\n`);
  return items.length;
}

const runDirectly = (() => {
  try {
    return Boolean(process.argv[1]) && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
  } catch {
    return false;
  }
})();
if (runDirectly) {
  const at = process.argv.indexOf("--project");
  const root = path.resolve(at > -1 ? process.argv[at + 1] : process.cwd());
  const { loadSettings } = await import("../project-settings.mjs");
  const canvasDir = path.join(root, "design-canvas");
  const n = writeTokenItems({ root, canvasDir, settings: loadSettings(canvasDir, "token-cleanup") });
  console.log(`cleanup: ${n} item(s) from the design code (tokens declared twice, the same value under two names, unused, written by hand) in design-canvas/generated/cleanup.json`);
}
