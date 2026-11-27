#!/usr/bin/env node
/**
 * design-canvas — sheets of real icon and picture sets, drawn with the product's own words, so a designer picks a set by eye.
 *
 *   node <skill>/tool/assets-sheet.mjs --canvas <slug> --words "<word>,<word>|<alternate>,..." [--per-kind 6] [--project <root>]
 *
 * The words are the things the product needs pictures for ("shopping cart, coffee, piggy bank"). `word|alternate` gives other
 * names a picture catalog may know the thing by (thiings.co only).
 *
 * Two sources:
 *   - Iconify's live catalog (api.iconify.design): every set whose license allows commercial use, that is not hidden, and whose
 *     category is not logos, brands, social, flags, maps, programming, archive or emoji. Emoji sets are the ordinary emoji drawn
 *     as images, which this skill never uses as icons or pictures. Each set is classified into one kind of iconography (KINDS);
 *     every name a search found is confirmed in the set's own icon list, and its drawing comes from that same answer, so a sheet
 *     never shows a broken cell. Per kind, the sets that hold the most of the words are drawn, the widely used ones after equally
 *     covering others, and at most two sets of one maker (prefixes sharing their first part) so different makers show.
 *   - thiings.co's 3D object pictures: one page per thing, its og:image the picture. Added as one set of kind "picture" when it
 *     answers; when it does not, the run goes on with Iconify alone.
 *
 * Writes one sheet per kind (design-canvas/evidence/<slug>/sheets/icons-<kind>.jpg: a row per set, a column per word) and
 * design-canvas/rounds/assets-catalog.json (every set with a hit: prefix, name, kind, license, the icon per word, the missing
 * words), which the plan check of --from-directions reads. Exit 0 with `ASSETS SHEETS (n sets on k sheets)` last; 2 on wrong
 * arguments or when Iconify cannot be reached.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { mkdirSync, realpathSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const ICONIFY = "https://api.iconify.design";
export const THIINGS = "https://www.thiings.co";
/** The kinds of iconography, in the order the sheets are drawn. */
export const KINDS = ["color illustration", "picture", "two-tone", "solid", "outline"];
/** How long one request may take, in ms. */
const TIMEOUT = 10_000;
/** The share of the words a set must hold to be drawn when some set of its kind does. */
export const COVER = 0.8;
/** Iconify's public search answers at most this many hits per request, so a capped answer is asked again over fewer sets. */
export const SEARCH_CAP = 128;
const GROUP = 10;
const PARALLEL = 16;
/** Sets of one maker a sheet shows at most. */
export const PER_FAMILY = 2;
export const familyOf = (prefix) => String(prefix).split("-")[0];

/** Licenses that allow commercial use without share-alike terms. */
const COMMERCIAL = /^(MIT|Apache-2\.0|ISC|CC0-1\.0|CC-BY-4\.0|CC-BY-3\.0|OFL-1\.1|BSD-[\w.-]+|0BSD|Unlicense)$/i;
/** Categories whose sets draw brands, places or code rather than things. */
const LEFT_OUT = /logo|brand|social|flag|map|location|programming|archive|emoji/i;
/** Sets nearly every generated app uses: drawn after sets that cover as much, never dropped. */
const COMMON = /^(mdi|mdi-light|material-symbols|material-symbols-light|ic|heroicons|heroicons-outline|lucide|tabler|ph|bi|fa\d*(-[a-z]+)?|ion|feather|ri|fluent)$/;

export const THIINGS_SET = {
  prefix: "thiings",
  name: "Thiings, 3D objects",
  license: "free PNG per picture; commercial use needs their license (thiings.co/terms): say so in the plan",
  kind: "picture",
  palette: true,
};

export const commercialLicense = (spdx) => COMMERCIAL.test(String(spdx ?? "")) && !/-(NC|SA)\b/i.test(String(spdx));

/** The sets of the catalog that may be drawn: `[{ prefix, name, total, license, category, palette }]`. */
export function keptSets(collections) {
  return Object.entries(collections ?? {})
    /* The "with icons" family is left out of every sheet. */
    .filter(([prefix, one]) => one && !one.hidden && !/^withicons/i.test(prefix) && commercialLicense(one.license?.spdx) && !LEFT_OUT.test(String(one.category ?? "")))
    .map(([prefix, one]) => ({ prefix, name: String(one.name ?? prefix), total: Number(one.total ?? 0), license: String(one.license?.spdx ?? ""), category: String(one.category ?? ""), palette: one.palette === true }));
}

/** A set's kind of iconography, from its palette, category, prefix and name. */
export function kindOf(set) {
  if (set.palette) return /high detail/i.test(set.category ?? "") ? "picture" : "color illustration";
  const tokens = `${set.prefix} ${set.name}`.toLowerCase().split(/[^a-z0-9]+/);
  if (tokens.some((one) => ["duotone", "twotone", "duo", "duoicons"].includes(one))) return "two-tone";
  if (tokens.some((one) => ["solid", "fill", "filled", "bold"].includes(one))) return "solid";
  return "outline";
}

export const isCommon = (prefix) => COMMON.test(prefix);

/** A --words value as `[{ word, alternates }]`, each word once. */
export function parseWords(text) {
  const seen = new Set();
  const out = [];
  for (const part of String(text ?? "").split(",")) {
    const [word, ...alternates] = part.split("|").map((one) => one.trim().toLowerCase().replace(/\s+/g, " ")).filter(Boolean);
    if (!word || seen.has(word)) continue;
    seen.add(word);
    out.push({ word, alternates });
  }
  return out;
}

const NEGATIVE = new Set(["off", "slash", "disabled", "x", "remove", "minus", "plus", "add", "cancel", "error", "alert", "check", "question", "lock", "search"]);

/** The best icon name for a word among a set's hits: an exact name first, else the shortest that holds the word's last term. */
export function bestHit(word, names) {
  const exact = [word.replace(/ /g, "-"), word.replace(/ /g, "")];
  const last = word.split(" ").pop();
  const holding = names.filter((one) => one.replace(/-/g, "").includes(last));
  const hit = exact.find((one) => holding.includes(one));
  if (hit) return hit;
  /* A name that holds the term as a whole part, and is not a crossed-out or removed variant, before one that only contains it. */
  const score = (one) => {
    const parts = one.split("-");
    return (parts.includes(last) ? 0 : 2) + (parts.some((part) => NEGATIVE.has(part)) ? 1 : 0);
  };
  return holding.sort((a, b) => score(a) - score(b) || a.length - b.length || a.localeCompare(b))[0] ?? null;
}

/** A request with the time limit; one that cannot be made throws `{ network }`. A rate limit (429) is waited out twice. */
async function ask(fetcher, address, { wait = 800 } = {}) {
  let response;
  for (let attempt = 0; ; attempt += 1) {
    try {
      response = await fetcher(address, { signal: AbortSignal.timeout(TIMEOUT) });
    } catch (error) {
      throw { network: `${address}: ${String(error?.cause?.code ?? error?.name ?? error?.message ?? error)}` };
    }
    if (response.status !== 429 || attempt >= 2) break;
    await new Promise((done) => setTimeout(done, wait * (attempt + 1)));
  }
  let text = "";
  try {
    text = await response.text();
  } catch (error) {
    throw { network: `${address}: the answer broke off (${String(error?.message ?? error)})` };
  }
  return { status: response.status, text };
}

/** Runs `jobs` (functions returning promises), at most `n` at a time, keeping their order. */
async function pool(jobs, n = PARALLEL) {
  const out = new Array(jobs.length);
  let next = 0;
  const lane = async () => {
    while (next < jobs.length) {
      const at = next++;
      out[at] = await jobs[at]();
    }
  };
  await Promise.all(Array.from({ length: Math.min(n, jobs.length) }, lane));
  return out;
}

export const searchAddress = (word, prefixes) => `${ICONIFY}/search?query=${encodeURIComponent(word)}&limit=999${prefixes ? `&prefixes=${prefixes.join(",")}` : ""}`;

/**
 * The hits of every word in every kept set: `Map<word, Map<prefix, names[]>>`. A word is asked over groups of sets at once; a group
 * whose answer reaches the search's cap is split and asked again, so no set's hits are cut off.
 */
export async function searchWords(words, prefixes, fetcher) {
  const hits = new Map(words.map((word) => [word, new Map()]));
  const groups = [];
  for (let at = 0; at < prefixes.length; at += GROUP) groups.push(prefixes.slice(at, at + GROUP));
  const askGroup = async (word, group) => {
    const answer = await ask(fetcher, searchAddress(word, group));
    if (answer.status !== 200) throw { network: `${searchAddress(word, group)}: answered ${answer.status}` };
    const icons = JSON.parse(answer.text).icons ?? [];
    if (icons.length >= SEARCH_CAP && group.length > 1) {
      const half = Math.ceil(group.length / 2);
      return [...(await askGroup(word, group.slice(0, half))), ...(await askGroup(word, group.slice(half)))];
    }
    return icons;
  };
  const jobs = words.flatMap((word) => groups.map((group) => async () => ({ word, icons: await askGroup(word, group) })));
  for (const { word, icons } of await pool(jobs)) {
    for (const id of icons) {
      const [prefix, name] = String(id).split(":");
      if (!prefix || !name) continue;
      const byPrefix = hits.get(word);
      if (!byPrefix.has(prefix)) byPrefix.set(prefix, []);
      byPrefix.get(prefix).push(name);
    }
  }
  return hits;
}

/** The small picture address of a thiings.co page, from its og:image; null for a page of no thing (the site's generic image). */
export function thiingsPicture(html) {
  const meta = /<meta[^>]+property=["']og:image["'][^>]*content=["']([^"']+)["']/i.exec(String(html)) ?? /<meta[^>]+content=["']([^"']+)["'][^>]*property=["']og:image["']/i.exec(String(html));
  const address = meta?.[1]?.replace(/&amp;/g, "&");
  if (!address) return null;
  const assets = /^(https:\/\/thiings-assets\.com\/i\/[A-Za-z0-9_-]+)\//.exec(address);
  if (assets) return `${assets[1]}/320.webp`;
  if (/\/_next\/image\?url=/.test(address)) return address.replace(/([?&])w=\d+/, "$1w=256").replace(/([?&])q=\d+/, "$1q=75");
  return null;
}

/** The slugs tried for a word on thiings.co: the dashed word, its last term, then its alternates. */
export function thiingsSlugs({ word, alternates = [] }) {
  const dash = (text) => text.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return [...new Set([dash(word), ...(word.includes(" ") ? [dash(word.split(" ").pop())] : []), ...alternates.map(dash)].filter(Boolean))];
}

/** One thing's picture: `{ slug, picture }`, `{ slug: null }` when no slug has one; throws `{ network }` when the site cannot be reached. */
export async function thiingsOf(entry, fetcher) {
  for (const slug of thiingsSlugs(entry)) {
    const answer = await ask(fetcher, `${THIINGS}/things/${slug}`);
    if (answer.status !== 200) continue;
    const picture = thiingsPicture(answer.text);
    if (picture) return { slug, picture };
  }
  return { slug: null, picture: null };
}

/** Every word's thiings.co picture: `{ icons: { word: { slug, picture } }, missing }`, or `{ error }` when the site does not answer. */
export async function thiingsSet(entries, fetcher) {
  try {
    const found = await Promise.all(entries.map((one) => thiingsOf(one, fetcher)));
    const icons = {};
    const missing = [];
    entries.forEach((one, at) => (found[at].picture ? (icons[one.word] = found[at]) : missing.push(one.word)));
    return { icons, missing };
  } catch (error) {
    if (error?.network) return { error: error.network };
    throw error;
  }
}

/** An icon of a set's JSON answer as a whole SVG, its aliases followed; null when the answer lacks it. */
export function svgOf(answer, name) {
  let icon = answer?.icons?.[name];
  let alias = answer?.aliases?.[name];
  for (let hops = 0; !icon && alias && hops < 4; hops += 1) {
    icon = answer.icons?.[alias.parent];
    alias = answer.aliases?.[alias.parent];
  }
  if (!icon?.body) return null;
  const w = icon.width ?? answer.width ?? 16;
  const h = icon.height ?? answer.height ?? 16;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${icon.left ?? answer.left ?? 0} ${icon.top ?? answer.top ?? 0} ${w} ${h}">${icon.body}</svg>`;
}

/**
 * Confirms every chosen name in its set's own icon list (one request per set) and keeps each drawing from that answer: a name the
 * set does not have is dropped into `missing`. Returns the sets with `svgs` by word; a set that cannot be asked keeps no icons.
 */
export async function confirmSets(sets, fetcher) {
  const jobs = sets.map((set) => async () => {
    if (set.prefix === "thiings") return set;
    const names = [...new Set(Object.values(set.icons))];
    const answer = await ask(fetcher, `${ICONIFY}/${set.prefix}.json?icons=${names.map(encodeURIComponent).join(",")}`);
    let parsed = null;
    try {
      parsed = answer.status === 200 ? JSON.parse(answer.text) : null;
    } catch {
      parsed = null;
    }
    const icons = {};
    const svgs = {};
    for (const [word, name] of Object.entries(set.icons)) {
      const svg = parsed && typeof parsed === "object" ? svgOf(parsed, name) : null;
      if (svg) {
        icons[word] = name;
        svgs[word] = svg;
      }
    }
    return { ...set, icons, svgs, missing: [...set.missing, ...Object.keys(set.icons).filter((word) => !icons[word])] };
  });
  return (await pool(jobs)).filter((set) => Object.keys(set.icons).length > 0);
}

/**
 * The catalog: every kept set with a hit, its kind, its icon per word and its missing words, and per kind the sets drawn.
 * `{ words, sets, sheets: { kind: { sets, reached } } }`, `reached` false when no set of the kind holds COVER of the words.
 */
export function collectSets({ sets, hits, words, thiings = null }) {
  const all = [];
  for (const set of sets) {
    const icons = {};
    for (const word of words) {
      const name = bestHit(word, hits.get(word)?.get(set.prefix) ?? []);
      if (name) icons[word] = name;
    }
    if (Object.keys(icons).length === 0) continue;
    all.push({ prefix: set.prefix, name: set.name, kind: kindOf(set), license: set.license, palette: set.palette, total: set.total, icons, missing: words.filter((word) => !icons[word]) });
  }
  if (thiings && !thiings.error && Object.keys(thiings.icons).length) {
    const icons = Object.fromEntries(Object.entries(thiings.icons).map(([word, one]) => [word, one.slug]));
    const pictures = Object.fromEntries(Object.entries(thiings.icons).map(([word, one]) => [word, one.picture]));
    all.push({ ...THIINGS_SET, total: null, icons, pictures, missing: thiings.missing });
  }
  return all;
}

/** The catalog of confirmed sets: per kind the sets drawn, at most PER_FAMILY of one maker. */
export function rankCatalog({ all, words, perKind = 6 }) {
  const need = Math.ceil(words.length * COVER);
  const covers = (one) => words.length - one.missing.length;
  const sheets = {};
  for (const kind of KINDS) {
    const ranked = all
      .filter((one) => one.kind === kind)
      .sort(
        (a, b) =>
          Number(b.prefix === "thiings" && covers(b) >= need) - Number(a.prefix === "thiings" && covers(a) >= need) ||
          covers(b) - covers(a) ||
          Number(isCommon(a.prefix)) - Number(isCommon(b.prefix)) ||
          (b.total ?? 0) - (a.total ?? 0) ||
          a.prefix.localeCompare(b.prefix),
      );
    if (ranked.length === 0) continue;
    const reaching = ranked.filter((one) => covers(one) >= need);
    const families = new Map();
    const shown = (reaching.length ? reaching : ranked).filter((one) => {
      const count = families.get(familyOf(one.prefix)) ?? 0;
      families.set(familyOf(one.prefix), count + 1);
      return count < PER_FAMILY;
    });
    sheets[kind] = { sets: shown.slice(0, perKind).map((one) => one.prefix), reached: reaching.length > 0 };
  }
  return { words, sets: all, sheets };
}

/** Collect, confirm and rank in one: the catalog the tool writes. */
export async function buildCatalog({ sets, hits, words, perKind = 6, thiings = null, fetcher }) {
  const all = await confirmSets(collectSets({ sets, hits, words, thiings }), fetcher);
  return rankCatalog({ all, words, perKind });
}

/** The address a set's icon for a word loads from; `color` (#rrggbb) tints a one-color icon. */
export function iconAddress(set, word, color = null) {
  if (set.prefix === "thiings") return set.pictures?.[word] ?? null;
  const name = set.icons[word];
  if (!name) return null;
  return `${ICONIFY}/${set.prefix}/${name}.svg${color && !set.palette ? `?color=${encodeURIComponent(color)}` : ""}`;
}

export const kindFile = (kind) => `icons-${kind.replace(/\s+/g, "-")}`;

const esc = (text) => String(text).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

/** One kind's sheet: a row per set, a column per word, each cell the icon at 56 px on white. */
export function sheetPage({ kind, sets, words, reached }) {
  const head = `<tr><th></th>${words.map((word) => `<th class="w">${esc(word)}</th>`).join("")}</tr>`;
  const rows = sets
    .map((set) => {
      const cells = words.map((word) => {
        if (set.prefix === "thiings") {
          const src = iconAddress(set, word);
          return `<td>${src ? `<img src="${esc(src)}" alt="">` : ""}</td>`;
        }
        const svg = set.svgs?.[word];
        return `<td>${svg ? `<span class="i${set.palette ? "" : " mono"}">${svg}</span>` : ""}</td>`;
      });
      const license = set.prefix === "thiings" ? "free PNG, commercial use needs their license" : set.license;
      return `<tr><th class="set"><b>${esc(set.name)}</b><span>${esc(set.prefix)} · ${esc(license)}</span><span>covers ${words.length - set.missing.length} of ${words.length}</span></th>${cells.join("")}</tr>`;
    })
    .join("");
  return `<!doctype html><html><head><meta charset="utf-8"><style>
body { margin: 0; padding: 16px; background: #ffffff; font: 13px/1.3 -apple-system, "Helvetica Neue", Arial, sans-serif; color: #5f5f5f; }
h1 { font-size: 18px; color: #2b2b2b; margin: 0 0 4px; }
p { margin: 0 0 12px; }
table { border-collapse: collapse; }
th.w { width: 76px; font-size: 11px; font-weight: 500; padding: 0 2px 6px; vertical-align: bottom; }
th.set { text-align: left; width: 230px; padding: 8px 12px 8px 0; font-weight: 400; }
th.set b { display: block; color: #2b2b2b; font-size: 14px; }
th.set span { display: block; font-size: 12px; }
td { width: 76px; height: 76px; text-align: center; border-top: 1px solid #ececec; }
td img, td .i svg { width: 56px; height: 56px; object-fit: contain; display: inline-block; vertical-align: middle; }
td .mono { color: #333333; }
</style></head><body><h1>${esc(kind)}</h1><p>${reached ? `sets that hold at least ${Math.round(COVER * 100)} percent of the words` : `no set of this kind holds ${Math.round(COVER * 100)} percent of the words: the best ones`}</p><table>${head}${rows}</table></body></html>`;
}

/** Photographs each kind's sheet into `outDir/icons-<kind>.jpg`, in one browser; returns the files written. */
export async function writeIconSheets(catalog, { outDir, chromium }) {
  const { withBrowser } = await import("./browser-lifecycle.mjs");
  const kinds = Object.keys(catalog.sheets);
  if (kinds.length === 0) return [];
  mkdirSync(outDir, { recursive: true });
  const written = [];
  const allowed = /^(file:|https:\/\/thiings-assets\.com\/)/;
  await withBrowser(
    chromium,
    {},
    async (browser) => {
      await Promise.all(
        kinds.map(async (kind) => {
          const sets = catalog.sheets[kind].sets.map((prefix) => catalog.sets.find((one) => one.prefix === prefix));
          const html = path.join(outDir, `${kindFile(kind)}.html`);
          const out = path.join(outDir, `${kindFile(kind)}.jpg`);
          writeFileSync(html, sheetPage({ kind, sets, words: catalog.words, reached: catalog.sheets[kind].reached }), "utf8");
          const page = await browser.newPage({ viewport: { width: 290 + catalog.words.length * 77, height: 400 } });
          try {
            await page.route("**/*", (route) => (allowed.test(route.request().url()) ? route.continue() : route.abort("blockedbyclient")));
            await page.goto(pathToFileURL(html).href);
            await page.waitForFunction(() => [...document.images].every((image) => image.complete), null, { timeout: 20_000 }).catch(() => undefined);
            await page.screenshot({ path: out, fullPage: true, type: "jpeg", quality: 82 });
            written.push(out);
          } finally {
            await page.close().catch(() => undefined);
          }
        }),
      );
    },
    { who: "icon-sheets", timeoutMs: 120_000 },
  );
  return KINDS.map((kind) => path.join(outDir, `${kindFile(kind)}.jpg`)).filter((file) => written.includes(file));
}

/** The command line read: `{ slug, words, perKind }`, or `{ error }`. */
export function parseArgs(argv) {
  const out = { perKind: 6 };
  for (let at = 0; at < argv.length; at += 1) {
    const flag = argv[at];
    const value = argv[at + 1];
    if (flag === "--project") {
      at += 1;
      continue;
    }
    if (!["--canvas", "--words", "--per-kind"].includes(flag)) return { error: `${JSON.stringify(flag)} is not an argument this tool reads` };
    if (value === undefined || value.startsWith("--")) return { error: `${flag} needs a value` };
    at += 1;
    if (flag === "--canvas") out.slug = value;
    if (flag === "--words") out.words = parseWords(value);
    if (flag === "--per-kind") out.perKind = Number(value);
  }
  if (!out.slug) return { error: "--canvas <slug> names the exploration" };
  if (!out.words?.length) return { error: '--words "<word>,<word>,..." names the things the product needs pictures for' };
  if (!Number.isInteger(out.perKind) || out.perKind < 1) return { error: "--per-kind is a whole number, 1 or more" };
  return out;
}

/** The table and the loading lines the run prints. */
export function reportLines(catalog, { sheets, catalogFile, thiingsNote = null }) {
  const lines = [];
  for (const file of sheets) lines.push(`sheet ${file}`);
  lines.push("Open each sheet with the Read tool and choose by eye, per direction, the set closest to its reference's own pictures or icons.");
  if (thiingsNote) lines.push(thiingsNote);
  lines.push("", "kind | prefix | name | license | coverage | missing");
  for (const kind of KINDS) {
    const sheet = catalog.sheets[kind];
    if (!sheet) continue;
    if (!sheet.reached) lines.push(`${kind}: no set holds ${Math.round(COVER * 100)} percent of the words; the best ones follow`);
    for (const prefix of sheet.sets) {
      const set = catalog.sets.find((one) => one.prefix === prefix);
      lines.push(`${kind} | ${set.prefix} | ${set.name} | ${set.license} | ${catalog.words.length - set.missing.length} of ${catalog.words.length} | ${set.missing.join(", ") || "none"}`);
    }
  }
  lines.push(
    "",
    'Loading a chosen icon, in the page from the start: <img src="https://api.iconify.design/<prefix>/<name>.svg">, with ?color=%23rrggbb for a one-color icon.',
    `A Thiings picture: <img src="<its address>">, each word's address in ${catalogFile} ("pictures").`,
    'The sources line: { "what": "<set name>", "found": "https://icon-sets.iconify.design/<prefix>/" }; for Thiings { "what": "Thiings", "found": "https://www.thiings.co/" }.',
  );
  return lines;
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
    console.error(`assets-sheet: ${args.error}. It reads --canvas <slug> --words "<word>,<word>|<alternate>,..." [--per-kind 6]`);
    process.exit(2);
  }
  const { projectFrom } = await import("./project-root.mjs");
  const { root, canvasDir } = projectFrom();
  const words = args.words.map((one) => one.word);
  const fetcher = globalThis.fetch;
  let catalog;
  let thiings;
  try {
    const [listed, things] = await Promise.all([ask(fetcher, `${ICONIFY}/collections`), thiingsSet(args.words, fetcher)]);
    if (listed.status !== 200) throw { network: `${ICONIFY}/collections: answered ${listed.status}` };
    thiings = things;
    const sets = keptSets(JSON.parse(listed.text));
    const hits = await searchWords(words, sets.map((one) => one.prefix), fetcher);
    catalog = await buildCatalog({ sets, hits, words, perKind: args.perKind, thiings, fetcher });
  } catch (error) {
    if (!error?.network) throw error;
    console.error(`assets-sheet: Iconify could not be reached (${error.network}); nothing was written`);
    console.log("ASSETS SHEETS UNCHECKED (network)");
    process.exit(2);
  }
  const catalogFile = path.join(canvasDir, "rounds", "assets-catalog.json");
  mkdirSync(path.dirname(catalogFile), { recursive: true });
  const kept = { ...catalog, sets: catalog.sets.map(({ svgs, ...rest }) => (void svgs, rest)) };
  writeFileSync(catalogFile, `${JSON.stringify({ at: new Date().toISOString(), ...kept }, null, 2)}\n`);
  const { chromium } = await import("playwright");
  const sheets = await writeIconSheets(catalog, { outDir: path.join(canvasDir, "evidence", args.slug, "sheets"), chromium });
  const thiingsNote = thiings?.error ? `thiings.co did not answer (${thiings.error}): the sheets show Iconify sets only` : null;
  for (const line of reportLines(catalog, { sheets: sheets.map((one) => path.relative(root, one)), catalogFile: path.relative(root, catalogFile), thiingsNote })) console.log(line);
  const shown = Object.values(catalog.sheets).reduce((sum, one) => sum + one.sets.length, 0);
  console.log(`ASSETS SHEETS (${shown} sets on ${sheets.length} sheets)`);
  process.exit(0);
}
