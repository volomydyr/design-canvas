/**
 * The icon and picture sheets (assets-sheet.mjs), with a stand-in for the network; the drawing is not run here.
 *
 *   node --test tool/tests/assets-sheet.test.mjs
 *
 * What these tests prove:
 *   - Only sets whose license allows commercial use, that are not hidden, and whose category is not logos, flags, programming,
 *     archive or emoji are kept; each is classified into one kind from its palette, category, prefix and name.
 *   - The best icon per word is an exact name, else the shortest that holds the word's last term as a whole part.
 *   - Coverage counts only names the set's own icon list confirms; per kind the sets reaching 80 percent are drawn, the widely
 *     used ones after equally covering others, at most two of one maker; when none reaches it, the best ones and a flag saying so.
 *   - A thiings.co page gives its small picture from og:image; a page of no thing gives none; the dashed word, its last term and
 *     the given alternates are tried in that order; a site that does not answer is said, never a failure.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { bestHit, buildCatalog, keptSets, kindOf, parseWords, searchWords, thiingsPicture, thiingsSet, thiingsSlugs } from "../assets-sheet.mjs";

const COLLECTIONS = {
  mdi: { name: "Material Design Icons", total: 7000, license: { spdx: "Apache-2.0" }, category: "Material", palette: false },
  rare: { name: "Rare Line", total: 300, license: { spdx: "MIT" }, category: "UI 24px", palette: false },
  "rare-solid": { name: "Rare Solid", total: 300, license: { spdx: "MIT" }, category: "UI 24px", palette: false },
  "fam-a": { name: "Fam A", total: 900, license: { spdx: "MIT" }, category: "UI Multicolor", palette: true },
  "fam-b": { name: "Fam B", total: 800, license: { spdx: "MIT" }, category: "UI Multicolor", palette: true },
  "fam-c": { name: "Fam C", total: 700, license: { spdx: "MIT" }, category: "UI Multicolor", palette: true },
  "pk-duotone": { name: "Pack Duotone", total: 100, license: { spdx: "CC-BY-4.0" }, category: "UI 24px", palette: false },
  soft3d: { name: "Soft 3D", total: 100, license: { spdx: "MIT" }, category: "High Detail Multicolor", palette: true },
  noto: { name: "Noto Emoji", total: 3000, license: { spdx: "Apache-2.0" }, category: "Emoji", palette: true },
  nc: { name: "No Commerce", total: 10, license: { spdx: "CC-BY-NC-4.0" }, category: "UI 24px", palette: false },
  sa: { name: "Share Alike", total: 10, license: { spdx: "CC-BY-SA-4.0" }, category: "UI 24px", palette: false },
  gpl: { name: "Copyleft", total: 10, license: { spdx: "GPL-3.0" }, category: "UI 24px", palette: false },
  logos: { name: "Logos", total: 10, license: { spdx: "MIT" }, category: "Logos", palette: true },
  gone: { name: "Hidden", total: 10, license: { spdx: "MIT" }, category: "UI 24px", hidden: true },
};
const WORDS = ["car", "home", "light bulb", "coffee", "key"];
/** What each set holds, by prefix: the search finds these, and the set's own list confirms all but `ghost`. */
const HOLDS = {
  mdi: ["car", "carrot", "home", "lightbulb", "coffee", "key"],
  rare: ["car-side", "home", "light-bulb", "coffee", "key-off", "key"],
  "rare-solid": ["car", "home", "coffee"],
  "fam-a": ["car", "home", "light-bulb", "coffee", "key"],
  "fam-b": ["car", "home", "light-bulb", "coffee", "key"],
  "fam-c": ["car", "home", "light-bulb", "coffee", "key"],
  "pk-duotone": ["car", "home"],
  soft3d: ["car", "home", "ghost-key", "coffee", "lightbulb"],
};
const GHOSTS = { soft3d: ["ghost-key"] };

function network({ thiingsDown = false } = {}) {
  const asked = [];
  const fetcher = async (address) => {
    asked.push(address);
    const url = new URL(address);
    const reply = (status, body) => ({ status, text: async () => (typeof body === "string" ? body : JSON.stringify(body)) });
    if (url.host === "www.thiings.co") {
      if (thiingsDown) throw Object.assign(new Error("fetch failed"), { cause: { code: "ENOTFOUND" } });
      const slug = url.pathname.split("/").pop();
      if (["car", "bulb", "coffee-cup", "home"].includes(slug)) return reply(200, `<meta property="og:image" content="https://thiings-assets.com/i/ID${slug}/og.png"/>`);
      return reply(200, `<meta property="og:image" content="https://www.thiings.co/meta-new.png"/>`);
    }
    if (url.pathname === "/search") {
      const query = url.searchParams.get("query");
      const last = query.split(" ").pop();
      const prefixes = url.searchParams.get("prefixes").split(",");
      return reply(200, { icons: prefixes.flatMap((prefix) => (HOLDS[prefix] ?? []).filter((name) => name.replace(/-/g, "").includes(last)).map((name) => `${prefix}:${name}`)) });
    }
    const json = /^\/([a-z0-9-]+)\.json$/.exec(url.pathname);
    if (json) {
      const prefix = json[1];
      const names = url.searchParams.get("icons").split(",");
      const have = names.filter((name) => (HOLDS[prefix] ?? []).includes(name) && !(GHOSTS[prefix] ?? []).includes(name));
      return reply(200, { prefix, width: 24, height: 24, icons: Object.fromEntries(have.map((name) => [name, { body: `<path d="M0 0h1"/>` }])), not_found: names.filter((name) => !have.includes(name)) });
    }
    return reply(404, "404");
  };
  return { fetcher, asked };
}

test("the license, category and hidden filters, and each set's kind", () => {
  const kept = keptSets(COLLECTIONS).map((one) => one.prefix);
  assert.deepEqual(kept.sort(), ["fam-a", "fam-b", "fam-c", "mdi", "pk-duotone", "rare", "rare-solid", "soft3d"]);
  const kinds = Object.fromEntries(keptSets(COLLECTIONS).map((one) => [one.prefix, kindOf(one)]));
  assert.deepEqual(kinds, { mdi: "outline", rare: "outline", "rare-solid": "solid", "fam-a": "color illustration", "fam-b": "color illustration", "fam-c": "color illustration", "pk-duotone": "two-tone", soft3d: "picture" });
  assert.equal(kindOf({ prefix: "icon-park-twotone", name: "IconPark TwoTone", palette: false }), "two-tone");
  assert.equal(kindOf({ prefix: "fa7-solid", name: "Font Awesome Solid", palette: false }), "solid");
});

test("the best name per word: exact first, else a whole part before a longer or crossed-out one", () => {
  assert.equal(bestHit("light bulb", ["lightbulb", "light-bulb-off", "light-bulb"]), "light-bulb");
  assert.equal(bestHit("car", ["carrot", "car-side"]), "car-side");
  assert.equal(bestHit("key", ["key-off", "key-2"]), "key-2");
  assert.equal(bestHit("home", ["house"]), null);
  assert.deepEqual(parseWords("Shopping cart|trolley, coffee, coffee"), [{ word: "shopping cart", alternates: ["trolley"] }, { word: "coffee", alternates: [] }]);
});

test("coverage counts confirmed icons only, ranking pushes common sets down and caps a maker at two", async () => {
  const { fetcher } = network();
  const sets = keptSets(COLLECTIONS);
  const hits = await searchWords(WORDS, sets.map((one) => one.prefix), fetcher);
  const catalog = await buildCatalog({ sets, hits, words: WORDS, perKind: 6, fetcher });
  const set = (prefix) => catalog.sets.find((one) => one.prefix === prefix);
  assert.equal(set("mdi").icons.car, "car", "car, not carrot");
  assert.deepEqual(set("soft3d").missing, ["key"], "a name the set's list does not confirm is missing");
  assert.ok(set("soft3d").svgs.car.startsWith('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">'));
  assert.deepEqual(catalog.sheets.outline, { sets: ["rare", "mdi"], reached: true }, "equal coverage: the less common set first");
  assert.deepEqual(catalog.sheets["color illustration"].sets, ["fam-a", "fam-b"], "two of one maker at most");
  assert.deepEqual(catalog.sheets.solid, { sets: ["rare-solid"], reached: false }, "none reaches 80 percent: the best, flagged");
  assert.deepEqual(catalog.sheets.picture, { sets: ["soft3d"], reached: true });
  assert.equal(catalog.sets.some((one) => one.prefix === "noto"), false, "no emoji set");
});

test("thiings.co: the picture from og:image, the slugs tried in order, and a site that does not answer", async () => {
  assert.equal(thiingsPicture('<meta property="og:image" content="https://thiings-assets.com/i/abc123/og.png"/>'), "https://thiings-assets.com/i/abc123/320.webp");
  assert.equal(
    thiingsPicture('<meta property="og:image" content="https://www.thiings.co/_next/image?url=https%3A%2F%2Fx.public.blob.vercel-storage.com%2Fa.png&amp;w=1000&amp;q=75"/>'),
    "https://www.thiings.co/_next/image?url=https%3A%2F%2Fx.public.blob.vercel-storage.com%2Fa.png&w=256&q=75",
  );
  assert.equal(thiingsPicture('<meta property="og:image" content="https://www.thiings.co/meta-new.png"/>'), null, "the site's own picture means no thing");
  assert.deepEqual(thiingsSlugs({ word: "light bulb", alternates: ["lamp"] }), ["light-bulb", "bulb", "lamp"]);
  const { fetcher, asked } = network();
  const words = parseWords("car, light bulb, coffee|coffee cup, piggy bank");
  const found = await thiingsSet(words, fetcher);
  assert.deepEqual(found.icons.car, { slug: "car", picture: "https://thiings-assets.com/i/IDcar/320.webp" });
  assert.equal(found.icons["light bulb"].slug, "bulb");
  assert.equal(found.icons.coffee.slug, "coffee-cup");
  assert.deepEqual(found.missing, ["piggy bank"]);
  assert.ok(asked.includes("https://www.thiings.co/things/light-bulb") && asked.includes("https://www.thiings.co/things/bank"));
  const down = await thiingsSet(words, network({ thiingsDown: true }).fetcher);
  assert.match(down.error, /www\.thiings\.co\/things\/.*ENOTFOUND/);
  /* With most words found it heads the picture sheet; when it does not answer, the sheets go on without it. */
  const all = network();
  const sets = keptSets(COLLECTIONS);
  const hits = await searchWords(WORDS, sets.map((one) => one.prefix), all.fetcher);
  const thiings = await thiingsSet(parseWords("car, home, light bulb, coffee|coffee cup, key"), all.fetcher);
  const catalog = await buildCatalog({ sets, hits, words: WORDS, thiings, fetcher: all.fetcher });
  assert.deepEqual(catalog.sheets.picture.sets, ["thiings", "soft3d"]);
  const set = catalog.sets.find((one) => one.prefix === "thiings");
  assert.equal(set.kind, "picture");
  assert.match(set.license, /commercial use needs their license \(thiings\.co\/terms\)/);
  const without = await buildCatalog({ sets, hits, words: WORDS, thiings: down, fetcher: all.fetcher });
  assert.deepEqual(without.sheets.picture.sets, ["soft3d"]);
});
