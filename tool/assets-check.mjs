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
 * Each item prints OK with the address to load it from, or MISSING with the nearest names the pack has. The last line is
 * `ASSETS PASS (n checked)` (exit 0), `ASSETS FAIL (n missing)` (exit 1), or, when a request could not be made,
 * `ASSETS UNCHECKED (...)` (exit 2): a network failure is never reported as a missing asset. Wrong arguments exit 2.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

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

/**
 * Every asset checked at once: `{ lines, last, code }`, `lines` in the order asked, `last` the verdict line, `code` its exit code.
 * `fetcher` is `fetch` or a stand-in with its signature.
 */
export async function checkAssets({ fonts = [], icons = [], pictures = [], iconify = [], thiings = [], fetcher = globalThis.fetch }) {
  const results = await Promise.all([
    ...fonts.map((one) => checkFont(one, fetcher)),
    ...icons.map((one) => checkPack(one, "icon", fetcher)),
    ...pictures.map((one) => checkPack(one, "picture", fetcher)),
    ...iconify.map((one) => checkIconify(one, fetcher)),
    ...thiings.map((one) => checkThiings(one, fetcher)),
  ]);
  const lines = results.flatMap((one) => one.lines);
  const missing = results.reduce((sum, one) => sum + one.missing, 0);
  const network = results.reduce((sum, one) => sum + one.network, 0);
  const checked = fonts.length + [...icons, ...pictures, ...iconify].reduce((sum, one) => sum + one.names.length, 0) + thiings.reduce((sum, one) => sum + one.slugs.length, 0);
  if (network) return { lines, last: `ASSETS UNCHECKED (${network} item(s) could not be checked over the network${missing ? `; ${missing} missing` : ""})`, code: 2 };
  if (missing) return { lines, last: `ASSETS FAIL (${missing} missing)`, code: 1 };
  return { lines, last: `ASSETS PASS (${checked} checked)`, code: 0 };
}

/** The command line read: `{ fonts, icons, pictures, iconify, thiings }`, or `{ error }`. */
export function parseArgs(argv) {
  const fonts = [];
  const icons = [];
  const pictures = [];
  const iconify = [];
  const thiings = [];
  for (let at = 0; at < argv.length; at += 1) {
    const flag = argv[at];
    const value = argv[at + 1];
    if (!["--font", "--icons", "--pictures", "--iconify", "--thiings"].includes(flag)) return { error: `${JSON.stringify(flag)} is not an argument this tool reads` };
    if (value === undefined || value.startsWith("--")) return { error: `${flag} needs a value` };
    at += 1;
    const read = flag === "--font" ? parseFont(value) : flag === "--iconify" ? parseIconify(value) : flag === "--thiings" ? parseThiings(value) : parsePack(value, flag);
    if (read.error) return { error: read.error };
    ({ "--font": fonts, "--icons": icons, "--pictures": pictures, "--iconify": iconify, "--thiings": thiings })[flag].push(read);
  }
  if (fonts.length + icons.length + pictures.length + iconify.length + thiings.length === 0) return { error: "name at least one --font, --icons, --pictures, --iconify or --thiings" };
  return { fonts, icons, pictures, iconify, thiings };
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
        `--pictures <npm package>@<version>:<name>,<name>, --iconify <prefix>:<name>,<name>, --thiings <slug>,<slug>, each as often as needed`,
    );
    process.exit(2);
  }
  const result = await checkAssets(args);
  for (const line of result.lines) console.log(line);
  console.log(result.last);
  process.exit(result.code);
}
