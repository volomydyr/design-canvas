#!/usr/bin/env node
/**
 * design-canvas — the fonts, icons and pictures a plan names, checked to exist before the plan is shown.
 *
 *   node <skill>/tool/assets-check.mjs --font "<Google Fonts family>:<weights>" [--font ...]
 *       --icons <npm package>@<version>:<name>,<name>,... [--icons ...] [--pictures <npm package>@<version>:<name>,...]
 *       --iconify <prefix>:<name>,<name>,... [--iconify ...] --thiings <slug>,<slug>,...
 *
 * A font exists when Google Fonts' css2 address for that family and those weights answers 200; when it does not, the family
 * alone and each weight are asked, so the line says which part is missing. An icon or a picture exists when a file of the
 * package at that version (jsDelivr's flat file list) has that base name, in any folder, with a common picture or icon extension;
 * a webfont pack keeps its icons as classes, so a name no file has is also looked for as a class in the package's stylesheets
 * (`.ph-shopping-cart:before`). An Iconify icon exists when the set's icon list (api.iconify.design/<prefix>.json?icons=...) does not
 * name it in `not_found`; a missing one is followed by the nearest names a search of that set finds. A thiings.co picture exists when
 * its page answers with the picture of that thing. Every request runs at the same time.
 *
 * A font that exists is then read for every character the product's screens show (the words and controls capture.mjs read off
 * the product's own frames, `design-canvas/shots/<page>/manifest.json` under --project or the working folder, plus --chars; emoji
 * and spaces left out): Google Fonts is asked as a browser asks, so it answers with the files split by `unicode-range`, and each
 * character is looked up in the cmap of the file whose range holds it, at every weight asked. A character no file draws is
 * MISSING with the text it was seen in, unless a --fallback family (one the look sets after the font) draws it.
 *
 * Each item prints OK with the address to load it from, or MISSING with the nearest names the pack has. The last line is
 * `ASSETS PASS (n checked)` (exit 0), `ASSETS FAIL (n missing)` (exit 1), or, when a request could not be made,
 * `ASSETS UNCHECKED (...)` (exit 2): a network failure is never reported as a missing asset. Wrong arguments exit 2.
 *
 * On a pass in a project with a canvas, each --font and --fallback family is saved into the folder the app serves
 * (`saveLocalFont` in explore-assets.mjs: `FONT SAVED ... <link rel="stylesheet" href="/design-canvas-fonts/<family>/font.css" />`),
 * the only place an option loads a font from, and each icon file into the icon module (`savePackIcons`: `<PackIcon src=... />`).
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { existsSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { brotliDecompressSync, inflateSync } from "node:zlib";

import { ICONIFY, THIINGS, thiingsPicture } from "./assets-sheet.mjs";

/** Extensions a file of an icon or picture pack has. */
export const ASSET_EXTS = ["svg", "png", "webp", "jpg", "jpeg", "gif", "avif"];
/** How many stylesheets of a webfont pack are read for its class names at most. */
const STYLESHEETS = 4;
/** How long one request may take, in ms. */
const TIMEOUT = 15_000;

/** A font argument: `{ family, weights }`, weights sorted (`"Figtree:400;700"`, `"Source Sans 3:400,600"`), or `{ error }`. */
export function parseFont(text) {
  const raw = String(text ?? "").trim();
  const at = raw.lastIndexOf(":");
  const family = (at === -1 ? raw : raw.slice(0, at)).trim();
  const list = at === -1 ? "" : raw.slice(at + 1);
  if (!family) return { error: `--font "${raw}": name a Google Fonts family, then its weights ("Figtree:400;700")` };
  const weights = [...new Set(list.split(/[;,\s]+/).filter(Boolean))];
  if (weights.some((one) => !/^\d{3}$/.test(one))) return { error: `--font "${raw}": the weights are three-digit numbers separated by ; or , ("Figtree:400;700")` };
  return { family, weights: weights.map(Number).sort((a, b) => a - b) };
}

/** A pack argument: `{ pkg, version, names }` (`"@phosphor-icons/core@2.1.1:shopping-cart,gear"`), or `{ error }`. */
export function parsePack(text, flag = "--icons") {
  const raw = String(text ?? "").trim();
  const hit = /^(@?[^@:\s]+)@([^:\s]+):(.+)$/.exec(raw);
  if (!hit) return { error: `${flag} "${raw}": write <npm package>@<version>:<name>,<name> ("@phosphor-icons/core@2.1.1:shopping-cart,gear")` };
  const names = [...new Set(hit[3].split(",").map((one) => one.trim()).filter(Boolean))];
  if (names.length === 0) return { error: `${flag} "${raw}": name at least one icon after the colon` };
  return { pkg: hit[1], version: hit[2], names };
}

/** An Iconify argument: `{ prefix, names }` (`"fluent-color:home,heart"`), or `{ error }`. */
export function parseIconify(text) {
  const raw = String(text ?? "").trim();
  const hit = /^([a-z0-9]+(?:-[a-z0-9]+)*):(.+)$/.exec(raw);
  if (!hit) return { error: `--iconify "${raw}": write <prefix>:<name>,<name> ("fluent-color:home,heart")` };
  const names = [...new Set(hit[2].split(",").map((one) => one.trim()).filter(Boolean))];
  if (names.length === 0) return { error: `--iconify "${raw}": name at least one icon after the colon` };
  return { prefix: hit[1], names };
}

/** A thiings.co argument: `{ slugs }` (`"piggy-bank,coffee-cup"`), or `{ error }`. */
export function parseThiings(text) {
  const slugs = [...new Set(String(text ?? "").split(",").map((one) => one.trim().toLowerCase()).filter(Boolean))];
  if (slugs.length === 0 || slugs.some((one) => !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(one))) return { error: `--thiings "${text}": write <slug>,<slug> ("piggy-bank,coffee-cup")` };
  return { slugs };
}

export const iconifyAddress = (prefix, name) => `${ICONIFY}/${prefix}/${name}.svg`;

/** The css2 address of a family at some weights (none: the family's default). */
export const fontAddress = (family, weights = []) =>
  `https://fonts.googleapis.com/css2?family=${family.trim().replace(/\s+/g, "+")}${weights.length ? `:wght@${weights.join(";")}` : ""}&display=swap`;
export const fileListAddress = (pkg, version) => `https://data.jsdelivr.com/v1/packages/npm/${pkg}@${version}?structure=flat`;
export const cdnAddress = (pkg, version, file) => `https://cdn.jsdelivr.net/npm/${pkg}@${version}${file.startsWith("/") ? "" : "/"}${file}`;

/** A request that answered: `{ status, text() }`; one that could not be made throws `{ network: <why> }`. */
async function ask(fetcher, address, { body = false } = {}) {
  let response;
  try {
    response = await fetcher(address, { signal: AbortSignal.timeout(TIMEOUT) });
  } catch (error) {
    throw { network: `${address}: ${String(error?.cause?.code ?? error?.name ?? error?.message ?? error)}` };
  }
  if (body && response.status === 200) {
    try {
      return { status: 200, body: await response.text() };
    } catch (error) {
      throw { network: `${address}: the answer broke off (${String(error?.message ?? error)})` };
    }
  }
  return { status: response.status };
}

/** A status that says the thing is not there, as against a server that failed. */
const absent = (status) => status === 400 || status === 404;

/** Edit distance, for the nearest names. */
function distance(a, b) {
  const row = Array.from({ length: b.length + 1 }, (_, n) => n);
  for (let i = 1; i <= a.length; i += 1) {
    let last = row[0];
    row[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const keep = row[j];
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, last + (a[i - 1] === b[j - 1] ? 0 : 1));
      last = keep;
    }
  }
  return row[b.length];
}

/** The names of `pool` nearest to `name`: those holding it or held by it first, then by edit distance; at most `count`. */
export function nearest(name, pool, count = 5) {
  const want = name.toLowerCase();
  return [...new Set(pool)]
    .map((one) => ({ one, score: (one.includes(want) || want.includes(one)) && Math.min(one.length, want.length) >= want.length * 0.6 ? Math.abs(one.length - want.length) / 100 : distance(want, one) }))
    .filter((one) => one.score <= Math.max(3, Math.ceil(want.length / 2)))
    .sort((a, b) => a.score - b.score || a.one.localeCompare(b.one))
    .slice(0, count)
    .map((one) => one.one);
}

/**
 * A font's lines: `{ lines, missing, network }`. Each weight is asked on its own, since an address with several weights answers 200
 * while it quietly leaves out the ones the family lacks.
 */
async function checkFont(font, fetcher) {
  const label = `font ${font.family}${font.weights.length ? ` ${font.weights.join(";")}` : ""}`;
  try {
    const asked = font.weights.length ? font.weights : [null];
    const each = await Promise.all(asked.map(async (weight) => ({ weight, status: (await ask(fetcher, fontAddress(font.family, weight === null ? [] : [weight]))).status })));
    const failed = each.find((one) => one.status !== 200 && !absent(one.status));
    if (failed) throw { network: `${fontAddress(font.family, failed.weight === null ? [] : [failed.weight])}: answered ${failed.status}` };
    const gone = each.filter((one) => one.status !== 200).map((one) => one.weight);
    if (gone.length === 0) return { lines: [`OK       ${label}  ${fontAddress(font.family, font.weights)}`], missing: 0, network: 0 };
    const family = gone.length === each.length && font.weights.length ? (await ask(fetcher, fontAddress(font.family))).status : 200;
    if (family !== 200 && !absent(family)) throw { network: `${fontAddress(font.family)}: answered ${family}` };
    if (absent(family) || gone.includes(null)) return { lines: [`MISSING  ${label}: Google Fonts has no family "${font.family}" (check its exact name on fonts.google.com)`], missing: 1, network: 0 };
    const have = each.filter((one) => one.status === 200).map((one) => one.weight);
    return {
      lines: [`MISSING  ${label}: the family exists, not at weight ${gone.join(", ")}${have.length ? ` (it has ${have.join(", ")} of those asked)` : ""}`],
      missing: 1,
      network: 0,
    };
  } catch (error) {
    if (error?.network) return { lines: [`NETWORK  ${label}: could not be checked (${error.network})`], missing: 0, network: 1 };
    throw error;
  }
}

/** The class names a stylesheet defines with a `:before` or `::before`, the way icon webfonts draw their glyphs. */
export function glyphClasses(css) {
  return [...new Set([...String(css).matchAll(/\.([A-Za-z0-9_-]+)::?before\b/g)].map((one) => one[1]))];
}

/** A pack's lines: `{ lines, missing, network }`. `kind` is "icon" or "picture". */
async function checkPack(pack, kind, fetcher) {
  const label = `${pack.pkg}@${pack.version}`;
  const unchecked = (why) => ({ lines: pack.names.map((name) => `NETWORK  ${kind} ${name} in ${label}: could not be checked (${why})`), missing: 0, network: pack.names.length });
  let listed;
  try {
    listed = await ask(fetcher, fileListAddress(pack.pkg, pack.version), { body: true });
  } catch (error) {
    if (error?.network) return unchecked(error.network);
    throw error;
  }
  if (absent(listed.status)) return { lines: [`MISSING  ${label}: no such package or version on npm (jsDelivr answered ${listed.status})`], missing: pack.names.length, network: 0 };
  if (listed.status !== 200) return unchecked(`${fileListAddress(pack.pkg, pack.version)}: answered ${listed.status}`);
  let files;
  try {
    files = (JSON.parse(listed.body).files ?? []).map((one) => String(one.name ?? "")).filter(Boolean);
  } catch {
    return unchecked(`${fileListAddress(pack.pkg, pack.version)}: the answer was not a file list`);
  }
  const ext = new RegExp(`\\.(?:${ASSET_EXTS.join("|")})$`, "i");
  const byBase = new Map();
  const add = (base, file) => {
    if (!byBase.has(base)) byBase.set(base, []);
    byBase.get(base).push(file);
  };
  for (const file of files.filter((one) => ext.test(one))) {
    const base = file.split("/").pop().replace(ext, "").toLowerCase();
    add(base, file);
    /* A style folder whose files carry its name (`fill/gear-fill.svg`) holds the same icon in that style. */
    const folder = (file.split("/").slice(-2, -1)[0] ?? "").toLowerCase();
    if (folder && base.endsWith(`-${folder}`)) add(base.slice(0, -folder.length - 1), file);
  }
  /* A webfont pack: its icons are classes in its stylesheets, read only when a name has no file. */
  let classes = null;
  const sheets = files.filter((one) => /\.css$/i.test(one)).sort((a, b) => Number(/\.min\.css$/i.test(b)) - Number(/\.min\.css$/i.test(a)) || a.length - b.length);
  const loadClasses = async () => {
    if (classes) return classes;
    const read = await Promise.all(sheets.slice(0, STYLESHEETS).map(async (file) => ({ file, answer: await ask(fetcher, cdnAddress(pack.pkg, pack.version, file), { body: true }) })));
    classes = read.filter((one) => one.answer.status === 200).map((one) => ({ file: one.file, names: glyphClasses(one.answer.body) }));
    return classes;
  };
  const lines = [];
  let missing = 0;
  try {
    for (const name of pack.names) {
      const exactFirst = (file) => (file.split("/").pop().replace(ext, "").toLowerCase() === name.toLowerCase() ? 0 : 1);
      const found = byBase.get(name.toLowerCase())?.sort((a, b) => exactFirst(a) - exactFirst(b));
      if (found) {
        const styles = [...new Set(found.map((file) => file.split("/").slice(-2, -1)[0] ?? "").filter(Boolean))];
        lines.push(`OK       ${kind} ${name}  ${cdnAddress(pack.pkg, pack.version, found[0])}${styles.length > 1 ? `  (in ${styles.length} styles: ${styles.join(", ")})` : ""}`);
        continue;
      }
      const sheetsRead = sheets.length ? await loadClasses() : [];
      const hit = sheetsRead.flatMap((one) => one.names.filter((cls) => cls === name || cls.endsWith(`-${name}`)).map((cls) => ({ cls, file: one.file })));
      const exact = hit.filter((one) => one.cls.split("-").slice(1).join("-") === name || one.cls === name);
      const chosen = exact.length ? exact : hit;
      if (chosen.length) {
        lines.push(`OK       ${kind} ${name}  class ${[...new Set(chosen.map((one) => one.cls))].slice(0, 4).join(", ")} from ${cdnAddress(pack.pkg, pack.version, chosen[0].file)}`);
        continue;
      }
      missing += 1;
      const pool = [...byBase.keys(), ...sheetsRead.flatMap((one) => one.names.map((cls) => cls.replace(/^[a-z]{1,4}-/, "")))];
      const near = nearest(name, pool);
      lines.push(`MISSING  ${kind} ${name} in ${label}${near.length ? `: nearest ${near.join(", ")}` : ": nothing near it in the pack"}`);
    }
  } catch (error) {
    if (error?.network) return unchecked(error.network);
    throw error;
  }
  return { lines, missing, network: 0 };
}

/** An Iconify set's lines: `{ lines, missing, network }`. */
async function checkIconify(set, fetcher) {
  const label = (name) => `icon ${set.prefix}:${name}`;
  const unchecked = (why) => ({ lines: set.names.map((name) => `NETWORK  ${label(name)}: could not be checked (${why})`), missing: 0, network: set.names.length });
  const address = `${ICONIFY}/${set.prefix}.json?icons=${set.names.map(encodeURIComponent).join(",")}`;
  let listed;
  try {
    listed = await ask(fetcher, address, { body: true });
  } catch (error) {
    if (error?.network) return unchecked(error.network);
    throw error;
  }
  if (absent(listed.status)) return { lines: [`MISSING  icon set ${set.prefix}: Iconify has no such set`], missing: set.names.length, network: 0 };
  if (listed.status !== 200) return unchecked(`${address}: answered ${listed.status}`);
  let answer;
  try {
    answer = JSON.parse(listed.body);
  } catch {
    return unchecked(`${address}: the answer was not an icon list`);
  }
  /* An unknown prefix answers 404 or the bare number 404. */
  if (answer === 404 || typeof answer !== "object" || answer === null) return { lines: [`MISSING  icon set ${set.prefix}: Iconify has no such set`], missing: set.names.length, network: 0 };
  const gone = new Set(Array.isArray(answer.not_found) ? answer.not_found : set.names.filter((name) => !answer.icons?.[name] && !answer.aliases?.[name]));
  const lines = [];
  let missing = 0;
  try {
    for (const name of set.names) {
      if (!gone.has(name)) {
        lines.push(`OK       ${label(name)}  ${iconifyAddress(set.prefix, name)}`);
        continue;
      }
      missing += 1;
      const search = await ask(fetcher, `${ICONIFY}/search?query=${encodeURIComponent(name.replace(/-/g, " "))}&prefixes=${set.prefix}&limit=999`, { body: true });
      let pool = [];
      try {
        pool = search.status === 200 ? (JSON.parse(search.body).icons ?? []).map((one) => String(one).split(":")[1]).filter(Boolean) : [];
      } catch {
        pool = [];
      }
      const near = nearest(name, pool);
      lines.push(`MISSING  ${label(name)}${near.length ? `: nearest ${near.join(", ")}` : ": nothing near it in the set"}`);
    }
  } catch (error) {
    if (error?.network) return unchecked(error.network);
    throw error;
  }
  return { lines, missing, network: 0 };
}

/** thiings.co pictures' lines: `{ lines, missing, network }`. */
async function checkThiings(list, fetcher) {
  const results = await Promise.all(
    list.slugs.map(async (slug) => {
      try {
        const page = await ask(fetcher, `${THIINGS}/things/${slug}`, { body: true });
        const picture = page.status === 200 ? thiingsPicture(page.body) : null;
        if (picture) return { line: `OK       picture thiings ${slug}  ${picture}`, missing: 0, network: 0 };
        if (page.status === 200 || absent(page.status)) return { line: `MISSING  picture thiings ${slug}: thiings.co has no thing of that name`, missing: 1, network: 0 };
        return { line: `NETWORK  picture thiings ${slug}: could not be checked (answered ${page.status})`, missing: 0, network: 1 };
      } catch (error) {
        if (error?.network) return { line: `NETWORK  picture thiings ${slug}: could not be checked (${error.network})`, missing: 0, network: 1 };
        throw error;
      }
    }),
  );
  return { lines: results.map((one) => one.line), missing: results.reduce((sum, one) => sum + one.missing, 0), network: results.reduce((sum, one) => sum + one.network, 0) };
}

/* ------------------------------------------------------------------ the characters the product shows, in every font */

/** A browser's user agent: Google Fonts serves a browser woff2 files split by `unicode-range`, the files a page really loads. */
export const BROWSER_AGENT = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

/** A character no font is asked for: an emoji (drawn by the system's emoji font), a space, a control, a joiner, a private-use glyph. */
export function typeCharacter(cp, next = 0) {
  if (next === 0xfe0f) return false;
  const one = String.fromCodePoint(cp);
  if (/[\p{White_Space}\p{Cc}\p{Cf}\p{Co}\p{Cs}\p{Emoji_Presentation}\p{Emoji_Modifier}\p{Regional_Indicator}]/u.test(one)) return false;
  if (cp >= 0xfe00 && cp <= 0xfe0f) return false;
  if (cp === 0x20e3) return false;
  if (cp >= 0x1f000 && /\p{Extended_Pictographic}/u.test(one)) return false;
  return true;
}

/** The characters some texts hold, each with the first text it came in: `Map<code point, text>`. */
export function charactersOf(texts) {
  const found = new Map();
  for (const text of texts) {
    const all = [...String(text ?? "")].map((one) => one.codePointAt(0));
    all.forEach((cp, at) => {
      if (!found.has(cp) && typeCharacter(cp, all[at + 1] ?? 0)) found.set(cp, String(text).trim().slice(0, 40));
    });
  }
  return found;
}

/**
 * The characters the product's screens show today: the words and controls capture.mjs read off every frame of the product's own
 * screens (`design-canvas/shots/<page>/manifest.json`), never off a direction's option frames. `{ chars, frames }`.
 */
export function productCharacters(root) {
  const shots = path.join(root, "design-canvas", "shots");
  const texts = [];
  let frames = 0;
  for (const page of existsSync(shots) ? readdirSync(shots) : []) {
    let manifest;
    try {
      manifest = JSON.parse(readFileSync(path.join(shots, page, "manifest.json"), "utf8"));
    } catch {
      continue;
    }
    for (const shot of Array.isArray(manifest?.shots) ? manifest.shots : []) {
      if (shot?.option || /[?&]explore=/.test(String(shot?.url ?? ""))) continue;
      frames += 1;
      for (const list of [shot.words, shot.controls]) if (Array.isArray(list)) texts.push(...list);
    }
  }
  return { chars: charactersOf(texts), frames };
}

/**
 * An address's path as a page, its ids left out: a segment that is a number, a UUID or a long hex or mixed id reads as `:id`, so
 * the exploration's `/websites/28db...` and the canvas's `/websites/decd...` are one page.
 */
export const pageShape = (address) => {
  let at = String(address ?? "");
  try {
    at = new URL(at, "http://x").pathname;
  } catch {
    at = at.split(/[?#]/)[0];
  }
  const parts = at.split("/").filter(Boolean).map((one) => (/^\d+$|^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$|^[0-9a-f]{16,}$|^(?=.*\d)[A-Za-z0-9_-]{20,}$/i.test(one) ? ":id" : one));
  return `/${parts.join("/")}`;
};

/**
 * The characters an exploration's pages show: the words and controls of the canvas's frames of today's app (design-canvas/shots)
 * whose address is one of the pages the map explores, now or later (`today.route`, ids left out by `pageShape`). Only those pages
 * are photographed in its rounds, so a font needs to draw only what they show: a language picker on a settings page that lists
 * every language in its own script is not on an overview's pictures. A map with no page that matches a frame reads every frame,
 * as the whole product. Returns `{ chars, frames, scoped }` (assets-check.mjs `charactersOf`).
 */
export function explorationCharacters({ root, slug }) {
  const shots = path.join(root, "design-canvas", "shots");
  const map = slug ? readJsonSafe(path.join(root, "design-canvas", "project", "explore", slug, "map.json")) : null;
  const routes = new Set(
    [...(map?.questions ?? []), ...(Array.isArray(map?.later) ? map.later : []), ...(Array.isArray(map?.newPages) ? map.newPages : [])]
      .map((one) => (one && typeof one === "object" ? one.today?.route : null))
      .filter((one) => typeof one === "string" && one)
      .map(pageShape),
  );
  const all = [];
  const mine = [];
  let names = [];
  try {
    names = readdirSync(shots);
  } catch {
    names = [];
  }
  for (const page of names) {
    const manifest = readJsonSafe(path.join(shots, page, "manifest.json"));
    for (const shot of Array.isArray(manifest?.shots) ? manifest.shots : []) {
      if (!shot || shot.option || /[?&]explore=/.test(String(shot.url ?? ""))) continue;
      const texts = [shot.words, shot.controls].flatMap((list) => (Array.isArray(list) ? list : []));
      all.push(texts);
      if (routes.has(pageShape(shot.url))) mine.push(texts);
    }
  }
  const scoped = mine.length > 0;
  return { chars: charactersOf((scoped ? mine : all).flat()), frames: (scoped ? mine : all).length, scoped };
}

function readJsonSafe(file) {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

/** The `U+XXXX` name of a code point. */
export const codeName = (cp) => `U+${cp.toString(16).toUpperCase().padStart(4, "0")}`;

/** A `unicode-range` value read: `[[from, to], ...]` (`U+0460-052F, U+20B4, U+4??`). */
export function unicodeRanges(text) {
  const ranges = [];
  for (const part of String(text ?? "").split(",")) {
    const hit = /^\s*U\+([0-9a-f?]+)(?:-([0-9a-f]+))?\s*$/i.exec(part);
    if (!hit) continue;
    if (hit[1].includes("?")) ranges.push([parseInt(hit[1].replace(/\?/g, "0"), 16), parseInt(hit[1].replace(/\?/g, "F"), 16)]);
    else ranges.push([parseInt(hit[1], 16), parseInt(hit[2] ?? hit[1], 16)]);
  }
  return ranges;
}

/** The `@font-face` rules of a stylesheet: `[{ family, weight, style, ranges (null: every character), src: [address] }]`. */
export function fontFaces(css) {
  const faces = [];
  for (const block of String(css ?? "").matchAll(/@font-face\s*\{([^}]*)\}/gi)) {
    const body = block[1];
    const prop = (name) => new RegExp(`(?:^|;|\\s)${name}\\s*:\\s*([^;]+)`, "i").exec(body)?.[1]?.trim() ?? null;
    const family = prop("font-family")?.replace(/^["']|["']$/g, "").trim();
    if (!family) continue;
    const range = prop("unicode-range");
    const src = [...(prop("src") ?? "").matchAll(/url\(\s*(["']?)([^"')]+)\1\s*\)/gi)].map((one) => one[2]);
    const weight = prop("font-weight") ?? "400";
    faces.push({ family, weight: weight === "normal" ? "400" : weight === "bold" ? "700" : weight, style: prop("font-style") ?? "normal", ranges: range ? unicodeRanges(range) : null, src });
  }
  return faces;
}

/** The known table tags of WOFF2, by index; only the ones this reader needs are named. */
const WOFF2_TAGS = { 0: "cmap", 10: "glyf", 11: "loca" };

function base128(buf, at) {
  let value = 0;
  for (let n = 0; n < 5; n += 1) {
    const byte = buf[at.at++];
    value = value * 128 + (byte & 0x7f);
    if (!(byte & 0x80)) return value;
  }
  throw new Error("bad UIntBase128");
}

/** The bytes of a font file's cmap table: sfnt (TrueType, OpenType), WOFF or WOFF2. Null when the file is none of those. */
function cmapBytes(buf) {
  const sig = buf.subarray(0, 4).toString("latin1");
  if (sig === "\0\x01\0\0" || sig === "OTTO" || sig === "true") {
    const count = buf.readUInt16BE(4);
    for (let n = 0; n < count; n += 1) {
      const at = 12 + n * 16;
      if (buf.subarray(at, at + 4).toString("latin1") === "cmap") return buf.subarray(buf.readUInt32BE(at + 8), buf.readUInt32BE(at + 8) + buf.readUInt32BE(at + 12));
    }
    return null;
  }
  if (sig === "wOFF") {
    const count = buf.readUInt16BE(12);
    for (let n = 0; n < count; n += 1) {
      const at = 44 + n * 20;
      if (buf.subarray(at, at + 4).toString("latin1") !== "cmap") continue;
      const offset = buf.readUInt32BE(at + 4);
      const packed = buf.readUInt32BE(at + 8);
      const plain = buf.readUInt32BE(at + 12);
      const data = buf.subarray(offset, offset + packed);
      return packed < plain ? inflateSync(data) : data;
    }
    return null;
  }
  if (sig === "wOF2") {
    if (buf.subarray(4, 8).toString("latin1") === "ttcf") return null;
    const count = buf.readUInt16BE(12);
    const packed = buf.readUInt32BE(20);
    const at = { at: 48 };
    const tables = [];
    for (let n = 0; n < count; n += 1) {
      const flags = buf[at.at++];
      let tag = WOFF2_TAGS[flags & 0x3f] ?? `#${flags & 0x3f}`;
      if ((flags & 0x3f) === 0x3f) {
        tag = buf.subarray(at.at, at.at + 4).toString("latin1");
        at.at += 4;
      }
      const version = (flags >> 6) & 3;
      const plain = base128(buf, at);
      const transformed = tag === "glyf" || tag === "loca" ? version === 0 : version !== 0;
      tables.push({ tag, length: transformed ? base128(buf, at) : plain });
    }
    /* The tables sit one after another in one Brotli stream, in the directory's order, without padding. */
    const stream = brotliDecompressSync(buf.subarray(at.at, at.at + packed));
    let offset = 0;
    for (const table of tables) {
      if (table.tag === "cmap") return stream.subarray(offset, offset + table.length);
      offset += table.length;
    }
    return null;
  }
  return null;
}

/**
 * Whether a font file draws a character: `(cp) => boolean`, read from its cmap's Unicode subtables (formats 4, 6 and 12), a
 * character mapped to glyph 0 counted as absent. Null when the file is not a font this reads.
 */
export function fontCharacters(input) {
  const buf = Buffer.from(input);
  let cmap;
  try {
    cmap = cmapBytes(buf);
  } catch {
    return null;
  }
  if (!cmap) return null;
  const subtables = [];
  const count = cmap.readUInt16BE(2);
  for (let n = 0; n < count; n += 1) {
    const platform = cmap.readUInt16BE(4 + n * 8);
    const encoding = cmap.readUInt16BE(6 + n * 8);
    if (platform === 0 || (platform === 3 && (encoding === 1 || encoding === 10))) subtables.push(cmap.subarray(cmap.readUInt32BE(8 + n * 8)));
  }
  const glyph = (table, cp) => {
    const format = table.readUInt16BE(0);
    if (format === 4) {
      if (cp > 0xffff) return 0;
      const segs = table.readUInt16BE(6) / 2;
      for (let s = 0; s < segs; s += 1) {
        const end = table.readUInt16BE(14 + s * 2);
        if (cp > end) continue;
        const start = table.readUInt16BE(16 + segs * 2 + s * 2);
        if (cp < start) return 0;
        const delta = table.readInt16BE(16 + segs * 4 + s * 2);
        const rangeAt = 16 + segs * 6 + s * 2;
        const range = table.readUInt16BE(rangeAt);
        if (range === 0) return (cp + delta) & 0xffff;
        const id = table.readUInt16BE(rangeAt + range + (cp - start) * 2);
        return id === 0 ? 0 : (id + delta) & 0xffff;
      }
      return 0;
    }
    if (format === 6) {
      const first = table.readUInt16BE(6);
      const entries = table.readUInt16BE(8);
      return cp >= first && cp < first + entries ? table.readUInt16BE(10 + (cp - first) * 2) : 0;
    }
    if (format === 12) {
      const groups = table.readUInt32BE(12);
      for (let g = 0; g < groups; g += 1) {
        const at = 16 + g * 12;
        const start = table.readUInt32BE(at);
        if (cp >= start && cp <= table.readUInt32BE(at + 4)) return table.readUInt32BE(at + 8) + (cp - start);
      }
      return 0;
    }
    return 0;
  };
  return (cp) => subtables.some((table) => glyph(table, cp) !== 0);
}

/** An answer from another host, asked as a browser asks; throws `{ network }` when it could not be had. */
async function browserAsk(fetcher, address) {
  let response;
  try {
    response = await fetcher(address, { signal: AbortSignal.timeout(TIMEOUT), headers: { "user-agent": BROWSER_AGENT } });
  } catch (error) {
    throw { network: `${address}: ${String(error?.cause?.code ?? error?.name ?? error?.message ?? error)}` };
  }
  if (response.status !== 200) throw { network: `${address}: answered ${response.status}` };
  return response;
}

/** The `@font-face` rules Google Fonts serves a browser for one css2 address. */
export const googleFaces = async (address, fetcher = globalThis.fetch) => fontFaces(await (await browserAsk(fetcher, address)).text());

/** A font file's characters by address (or project path, read with `readLocal`), each file read once per `cache`. */
function loadFont(address, { fetcher, cache, readLocal }) {
  if (!cache.has(address))
    cache.set(
      address,
      (async () => {
        const local = !/^https?:/i.test(address);
        const bytes = local ? (readLocal ? readLocal(address) : null) : Buffer.from(await (await browserAsk(fetcher, address)).arrayBuffer());
        const has = bytes ? fontCharacters(bytes) : null;
        if (!has) throw { network: `${address}: not a font file this check reads` };
        return has;
      })(),
    );
  return cache.get(address);
}

/**
 * Which of `chars` a family's faces do not draw: `[{ cp, text, weights }]`, `weights` the weights without it when only some are.
 * A character is drawn at a weight when a face of that weight covers it in its `unicode-range` and its file maps it, or when a
 * face of `fallbacks` (a family the look sets after it) does. Throws `{ network }` when a file could not be read.
 */
export async function missingCharacters(faces, chars, { fallbacks = [], fetcher = globalThis.fetch, cache = new Map(), readLocal = null } = {}) {
  const draws = async (list, cp) => {
    for (const face of list) {
      if (face.ranges && !face.ranges.some(([from, to]) => cp >= from && cp <= to)) continue;
      if (face.src.length && (await loadFont(face.src[0], { fetcher, cache, readLocal }))(cp)) return true;
    }
    return false;
  };
  const upright = faces.filter((one) => one.style === "normal");
  const weights = [...new Set(upright.map((one) => one.weight))];
  const missing = [];
  for (const [cp, text] of chars) {
    const gaps = [];
    for (const weight of weights) if (!(await draws(upright.filter((one) => one.weight === weight), cp))) gaps.push(weight);
    if (gaps.length && !(await draws(fallbacks, cp))) missing.push({ cp, text, weights: gaps.length === weights.length ? [] : gaps });
  }
  return missing;
}

/** The refusal for a font without characters the product shows. */
export function missingLine(family, missing) {
  const names = missing.map((one) => `${String.fromCodePoint(one.cp)} (${codeName(one.cp)})${one.weights.length ? ` at weight ${one.weights.join(", ")}` : ""}`);
  const list = names.length <= 2 ? names.join(" or ") : `${names.slice(0, 8).join(", ")}${names.length > 8 ? ` and ${names.length - 8} more` : ""}`;
  const inAmounts = missing.every((one) => /\d/.test(one.text));
  const seen = [...new Set(missing.map((one) => `"${one.text}"`))].slice(0, 3).join(", ");
  const single = missing.length === 1;
  return (
    `${family} has no ${list}, which the product shows${inAmounts ? " in amounts" : ""} (${seen}): ` +
    `pick a font that has ${single ? "it" : "them"}, or name a fallback the look sets for ${single ? "that sign" : "those characters"} only`
  );
}

/** One Google Fonts family checked for the product's characters: `{ lines, missing, network }`. */
async function checkFontCharacters(font, { chars, fallbacks, fetcher, cache }) {
  const label = `font ${font.family}${font.weights.length ? ` ${font.weights.join(";")}` : ""}`;
  try {
    const faces = await googleFaces(fontAddress(font.family, font.weights), fetcher);
    const extra = (await Promise.all(fallbacks.map((one) => googleFaces(fontAddress(one.family, one.weights), fetcher)))).flat();
    const missing = await missingCharacters(faces, chars, { fallbacks: extra, fetcher, cache });
    if (missing.length) return { lines: [`MISSING  ${label}: ${missingLine(font.family, missing)}`], missing: 1, network: 0 };
    const helped = fallbacks.length ? ` (with ${fallbacks.map((one) => one.family).join(", ")} for those it has not)` : "";
    return { lines: [`OK       ${label}  draws all ${chars.size} characters the product shows${helped}`], missing: 0, network: 0 };
  } catch (error) {
    if (error?.network) return { lines: [`NETWORK  ${label}: its characters could not be checked (${error.network})`], missing: 0, network: 1 };
    throw error;
  }
}

/**
 * Every asset checked at once: `{ lines, last, code }`, `lines` in the order asked, `last` the verdict line, `code` its exit code.
 * `fetcher` is `fetch` or a stand-in with its signature.
 */
export async function checkAssets({ fonts = [], fallbacks = [], icons = [], pictures = [], iconify = [], thiings = [], chars = null, fetcher = globalThis.fetch }) {
  const cache = new Map();
  /* A font that exists is then read for every character the product shows; a fallback is only checked to exist. */
  const fontAndCharacters = async (font) => {
    const found = await checkFont(font, fetcher);
    if (found.missing || found.network || !chars?.size) return found;
    const drawn = await checkFontCharacters(font, { chars, fallbacks, fetcher, cache });
    return { lines: [...found.lines, ...drawn.lines], missing: drawn.missing, network: drawn.network };
  };
  const results = await Promise.all([
    ...fonts.map(fontAndCharacters),
    ...fallbacks.map((one) => checkFont(one, fetcher)),
    ...icons.map((one) => checkPack(one, "icon", fetcher)),
    ...pictures.map((one) => checkPack(one, "picture", fetcher)),
    ...iconify.map((one) => checkIconify(one, fetcher)),
    ...thiings.map((one) => checkThiings(one, fetcher)),
  ]);
  const lines = results.flatMap((one) => one.lines);
  const missing = results.reduce((sum, one) => sum + one.missing, 0);
  const network = results.reduce((sum, one) => sum + one.network, 0);
  const checked = fonts.length + fallbacks.length + [...icons, ...pictures, ...iconify].reduce((sum, one) => sum + one.names.length, 0) + thiings.reduce((sum, one) => sum + one.slugs.length, 0);
  if (network) return { lines, last: `ASSETS UNCHECKED (${network} item(s) could not be checked over the network${missing ? `; ${missing} missing` : ""})`, code: 2 };
  if (missing) return { lines, last: `ASSETS FAIL (${missing} missing)`, code: 1 };
  return { lines, last: `ASSETS PASS (${checked} checked)`, code: 0 };
}

/** The addresses the OK lines name, to download them into the project. */
export const addressesIn = (lines) => [...new Set(lines.flatMap((line) => (/^OK\b/.test(line) ? (line.match(/https?:\/\/[^\s"'`()<>]+/g) ?? []) : [])))];

/** The command line read: `{ fonts, fallbacks, icons, pictures, iconify, thiings, project, canvas, chars }`, or `{ error }`. */
export function parseArgs(argv) {
  const fonts = [];
  const fallbacks = [];
  const icons = [];
  const pictures = [];
  const iconify = [];
  const thiings = [];
  let project = null;
  let canvas = null;
  let chars = "";
  for (let at = 0; at < argv.length; at += 1) {
    const flag = argv[at];
    const value = argv[at + 1];
    if (!["--font", "--fallback", "--icons", "--pictures", "--iconify", "--thiings", "--project", "--chars", "--canvas"].includes(flag)) return { error: `${JSON.stringify(flag)} is not an argument this tool reads` };
    if (value === undefined || value.startsWith("--")) return { error: `${flag} needs a value` };
    at += 1;
    if (flag === "--project") {
      project = value;
      continue;
    }
    if (flag === "--canvas") {
      canvas = value;
      continue;
    }
    if (flag === "--chars") {
      chars += value;
      continue;
    }
    const read =
      flag === "--font" || flag === "--fallback" ? parseFont(value) : flag === "--iconify" ? parseIconify(value) : flag === "--thiings" ? parseThiings(value) : parsePack(value, flag);
    if (read.error) return { error: read.error };
    ({ "--font": fonts, "--fallback": fallbacks, "--icons": icons, "--pictures": pictures, "--iconify": iconify, "--thiings": thiings })[flag].push(read);
  }
  if (fonts.length + icons.length + pictures.length + iconify.length + thiings.length === 0) return { error: "name at least one --font, --icons, --pictures, --iconify or --thiings" };
  if (fallbacks.length && !fonts.length) return { error: "--fallback names a family a look sets after a --font for the characters that font has not: name the --font too" };
  return { fonts, fallbacks, icons, pictures, iconify, thiings, project, canvas, chars };
}

const isMain = (() => {
  try {
    return Boolean(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
})();

if (isMain) {
  const args = parseArgs(process.argv.slice(2));
  if (args.error) {
    console.error(
      `assets-check: ${args.error}. It reads --font "<Google Fonts family>:<weights>", --icons <npm package>@<version>:<name>,<name>, ` +
        `--pictures <npm package>@<version>:<name>,<name>, --iconify <prefix>:<name>,<name>, --thiings <slug>,<slug>, each as often as needed, ` +
        `--fallback "<Google Fonts family>:<weights>" for characters a --font has not, --project <root>, --canvas <the exploration's slug> and --chars "<text>"`,
    );
    process.exit(2);
  }
  /* The characters every font must draw: those the product's captured screens show (with --canvas, those of the exploration's
     pages only, `explorationCharacters`), and any named with --chars. */
  const root = path.resolve(args.project ?? process.cwd());
  const shown = !args.fonts.length ? { chars: new Map(), frames: 0 } : args.canvas ? explorationCharacters({ root, slug: args.canvas }) : productCharacters(root);
  if (args.fonts.length && args.canvas) console.log(shown.scoped ? `NOTE     the fonts are read for the characters the ${args.canvas} exploration's pages show (${shown.frames} frame(s))` : `NOTE     no frame of the canvas is one of the ${args.canvas} exploration's pages: the fonts are read for every page the product shows`);
  for (const [cp, text] of charactersOf([args.chars])) if (!shown.chars.has(cp)) shown.chars.set(cp, text);
  if (args.fonts.length && !shown.frames && !args.chars)
    console.log(`NOTE     no captured screens in ${root}/design-canvas/shots: the fonts were not read for the characters the product shows (run it from the project, or pass --project <root> or --chars "<text>")`);
  const result = await checkAssets({ ...args, chars: shown.chars });
  for (const line of result.lines) console.log(line);
  /* What passed is downloaded into the project now, once, so no build, check or round waits on another host for it later. Each
     font is also saved into the folder the app serves, the one place an option loads a font from, and each icon file into the
     icon module an option draws pack icons with. */
  if (result.code === 0) {
    const { fontSavedLine, iconAddresses, saveLine, saveLocalFont, savePackIcons } = await import("./explore-assets.mjs");
    const canvasDir = path.join(root, "design-canvas");
    const store = existsSync(canvasDir) ? path.join(canvasDir, "rounds", "_outside") : null;
    const line = await saveLine(addressesIn(result.lines), store ? { root: store } : {});
    if (line) console.log(line);
    if (store) {
      for (const font of [...args.fonts, ...args.fallbacks]) console.log(fontSavedLine(await saveLocalFont({ root, family: font.family, weights: font.weights, store })));
      const icons = await savePackIcons({ root, canvasDir, addresses: iconAddresses(addressesIn(result.lines)), store });
      if (icons?.line) console.log(`${icons.line}: an option draws each with <PackIcon src="<its address above>" /> from design-canvas/project/explore/pack-icons`);
    } else if (args.fonts.length) console.log(`NOTE     no design-canvas folder in ${root}: the fonts were not saved into the app's own folder (run it from the project, or pass --project <root>)`);
  }
  console.log(result.last);
  process.exit(result.code);
}
