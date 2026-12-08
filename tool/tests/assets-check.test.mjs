/**
 * The asset check (assets-check.mjs), with a stand-in for the network.
 *
 *   node --test tool/tests/assets-check.test.mjs
 *
 * What these tests prove:
 *   - A font passes when each weight's css2 address answers 200; a weight the family lacks and a family Google Fonts does not
 *     have are each named, and an address with several weights is never trusted alone.
 *   - An icon is found by its file's base name in any folder of the package, with its styles listed; a webfont pack's icon is found
 *     as a class in its stylesheet; a missing name gets the pack's nearest names; a package or version npm lacks is missing.
 *   - A request that cannot be made, or a server error, is said as a network failure with exit 2, never as missing.
 *   - The last line is ASSETS PASS (exit 0) or ASSETS FAIL (n missing) (exit 1); the arguments are read as the card writes them.
 *   - --iconify checks each icon in the set's own list (a missing one with the nearest names a search finds); --thiings checks
 *     each picture's page; a set Iconify lacks is missing, and a network failure is said as one.
 *   - A font file's characters are read from its cmap (TrueType and WOFF2 fixtures, with and without the hryvnia sign); a font
 *     that exists but does not draw a character the product shows is ASSETS FAIL with the line that names the character, the
 *     text it was seen in and the way out; a --fallback family that draws it passes; a font file that could not be read is
 *     unchecked. The characters come from the captured frames of the product's own screens, never option frames, and leave
 *     out emoji, spaces and joiners.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

import { charactersOf, checkAssets, fontAddress, fontCharacters, glyphClasses, nearest, parseArgs, parseFont, parsePack, productCharacters, unicodeRanges } from "../assets-check.mjs";
import { fixtureFont } from "./fixture-font.mjs";

const FAMILIES = { Figtree: [400, 500, 700], Lobster: [400] };
const PACKAGES = {
  "@phosphor-icons/core@2.1.1": ["/assets/regular/gear.svg", "/assets/fill/gear-fill.svg", "/assets/regular/shopping-cart.svg", "/assets/fill/shopping-cart-fill.svg", "/assets/regular/shopping-bag.svg", "/package.json"],
  "@phosphor-icons/web@2.1.1": ["/src/regular/style.css", "/src/regular/Phosphor.woff2"],
};
const CSS = { "/src/regular/style.css": ".ph.ph-gear:before { content: '\\e1'; } .ph.ph-shopping-cart::before { content: '\\e2'; } .ph-house:before{}" };

/** A stand-in for fetch: Google Fonts answers by the families above, jsDelivr by the packages; `down` hosts fail to connect. */
function network({ down = [], broken = [] } = {}) {
  const asked = [];
  const fetcher = async (address) => {
    asked.push(address);
    const url = new URL(address);
    if (down.includes(url.host)) throw Object.assign(new TypeError("fetch failed"), { cause: { code: "ENOTFOUND" } });
    if (broken.includes(url.host)) return { status: 503, text: async () => "" };
    if (url.host === "fonts.googleapis.com") {
      const [family, axis] = url.searchParams.get("family").split(":");
      const weights = FAMILIES[family];
      if (!weights) return { status: 400, text: async () => "" };
      const want = axis ? axis.replace("wght@", "").split(";").map(Number) : [];
      /* As the real service does: several weights answer 200 while any of them exists. */
      return { status: want.length === 0 || want.some((one) => weights.includes(one)) ? 200 : 400, text: async () => "" };
    }
    if (url.host === "data.jsdelivr.com") {
      const key = decodeURIComponent(url.pathname.replace("/v1/packages/npm/", ""));
      const files = PACKAGES[key];
      return files ? { status: 200, text: async () => JSON.stringify({ files: files.map((name) => ({ name })) }) } : { status: 404, text: async () => "" };
    }
    if (url.host === "cdn.jsdelivr.net") {
      const file = url.pathname.replace(/^\/npm\/@?[^@]+@[^/]+/, "");
      return CSS[file] ? { status: 200, text: async () => CSS[file] } : { status: 404, text: async () => "" };
    }
    return { status: 404, text: async () => "" };
  };
  return { fetcher, asked };
}

test("the arguments read as the card writes them", () => {
  assert.deepEqual(parseFont("Figtree:700;400"), { family: "Figtree", weights: [400, 700] });
  assert.deepEqual(parseFont("Source Sans 3:400,600"), { family: "Source Sans 3", weights: [400, 600] });
  assert.match(parseFont("Figtree:bold").error, /three-digit numbers/);
  assert.deepEqual(parsePack("@phosphor-icons/core@2.1.1:shopping-cart, gear"), { pkg: "@phosphor-icons/core", version: "2.1.1", names: ["shopping-cart", "gear"] });
  assert.match(parsePack("remixicon:home").error, /<npm package>@<version>:<name>/);
  assert.match(parseArgs(["--font"]).error, /--font needs a value/);
  assert.match(parseArgs([]).error, /at least one/);
  assert.match(parseArgs(["--colors", "x"]).error, /not an argument/);
  assert.equal(fontAddress("Source Sans 3", [400, 600]), "https://fonts.googleapis.com/css2?family=Source+Sans+3:wght@400;600&display=swap");
});

test("fonts: each weight is asked alone; a missing weight and a missing family are named", async () => {
  const { fetcher } = network();
  const result = await checkAssets({ fonts: [parseFont("Figtree:400;700"), parseFont("Figtree:400;950"), parseFont("Figtreee:400"), parseFont("Lobster")], fetcher });
  assert.match(result.lines[0], /^OK {7}font Figtree 400;700 {2}https:\/\/fonts\.googleapis\.com\/css2\?family=Figtree:wght@400;700&display=swap$/);
  assert.match(result.lines[1], /^MISSING {2}font Figtree 400;950: the family exists, not at weight 950 \(it has 400 of those asked\)$/);
  assert.match(result.lines[2], /^MISSING {2}font Figtreee 400: Google Fonts has no family "Figtreee"/);
  assert.match(result.lines[3], /^OK {7}font Lobster /);
  assert.equal(result.last, "ASSETS FAIL (2 missing)");
  assert.equal(result.code, 1);
});

test("icons: found by file in any folder with their styles, or as a webfont class; missing ones get the nearest names", async () => {
  const { fetcher } = network();
  const result = await checkAssets({
    icons: [parsePack("@phosphor-icons/core@2.1.1:shopping-cart,gear,shoping-cart"), parsePack("@phosphor-icons/web@2.1.1:shopping-cart,house"), parsePack("nopack@1.0.0:x,y")],
    fetcher,
  });
  assert.match(result.lines[0], /^OK {7}icon shopping-cart {2}https:\/\/cdn\.jsdelivr\.net\/npm\/@phosphor-icons\/core@2\.1\.1\/assets\/regular\/shopping-cart\.svg {2}\(in 2 styles: regular, fill\)$/);
  assert.match(result.lines[1], /^OK {7}icon gear /);
  assert.match(result.lines[2], /^MISSING {2}icon shoping-cart in @phosphor-icons\/core@2\.1\.1: nearest shopping-cart, shopping-bag/);
  assert.match(result.lines[3], /^OK {7}icon shopping-cart {2}class ph-shopping-cart from https:\/\/cdn\.jsdelivr\.net\/npm\/@phosphor-icons\/web@2\.1\.1\/src\/regular\/style\.css$/);
  assert.match(result.lines[4], /^OK {7}icon house {2}class ph-house/);
  assert.match(result.lines[5], /^MISSING {2}nopack@1\.0\.0: no such package or version on npm/);
  assert.equal(result.last, "ASSETS FAIL (3 missing)", "one missing icon and the two names of the missing package");
});

test("everything present passes; requests run at the same time", async () => {
  const { fetcher, asked } = network();
  const result = await checkAssets({ fonts: [parseFont("Figtree:400;700")], icons: [parsePack("@phosphor-icons/core@2.1.1:gear")], pictures: [parsePack("@phosphor-icons/core@2.1.1:shopping-bag")], fetcher });
  assert.equal(result.last, "ASSETS PASS (3 checked)");
  assert.equal(result.code, 0);
  assert.match(result.lines[2], /^OK {7}picture shopping-bag /);
  assert.equal(asked.length, 4, "two weights, and one file list per pack");
});

test("a network failure is said as such, never as missing", async () => {
  const down = await checkAssets({ fonts: [parseFont("Figtree:400")], icons: [parsePack("@phosphor-icons/core@2.1.1:gear,nothing-like-it")], fetcher: network({ down: ["data.jsdelivr.com"] }).fetcher });
  assert.match(down.lines[1], /^NETWORK {2}icon gear in @phosphor-icons\/core@2\.1\.1: could not be checked \(.*ENOTFOUND\)$/);
  assert.equal(down.lines.filter((one) => one.startsWith("MISSING")).length, 0);
  assert.equal(down.last, "ASSETS UNCHECKED (2 item(s) could not be checked over the network)");
  assert.equal(down.code, 2);
  const failing = await checkAssets({ fonts: [parseFont("Figtree:400")], fetcher: network({ broken: ["fonts.googleapis.com"] }).fetcher });
  assert.match(failing.lines[0], /^NETWORK {2}font Figtree 400: could not be checked \(.*answered 503\)$/);
  assert.equal(failing.code, 2);
});

test("the helpers: glyph classes and nearest names", () => {
  assert.deepEqual(glyphClasses(CSS["/src/regular/style.css"]), ["ph-gear", "ph-shopping-cart", "ph-house"]);
  assert.deepEqual(nearest("shoping-cart", ["car", "pi", "shopping-cart", "shopping-bag", "zzz"]).slice(0, 2), ["shopping-cart", "shopping-bag"]);
});

/* ------------------------------------------------------------------ Iconify icons and thiings.co pictures */

/** A stand-in for Iconify and thiings.co: the set `uix` holds home and heart; thiings.co has a piggy bank. */
function iconNetwork({ down = false } = {}) {
  return async (address) => {
    if (down) throw Object.assign(new Error("fetch failed"), { cause: { code: "ECONNREFUSED" } });
    const url = new URL(address);
    const reply = (status, body) => ({ status, text: async () => (typeof body === "string" ? body : JSON.stringify(body)) });
    if (url.host === "www.thiings.co")
      return reply(200, url.pathname.endsWith("/piggy-bank") ? '<meta property="og:image" content="https://thiings-assets.com/i/PIG/og.png"/>' : '<meta property="og:image" content="https://www.thiings.co/meta-new.png"/>');
    if (url.pathname === "/search") return reply(200, { icons: ["uix:home", "uix:home-alt", "uix:house"] });
    if (url.pathname === "/uix.json") {
      const names = url.searchParams.get("icons").split(",");
      const have = names.filter((name) => ["home", "heart"].includes(name));
      return reply(200, { prefix: "uix", icons: Object.fromEntries(have.map((name) => [name, { body: "" }])), ...(have.length < names.length ? { not_found: names.filter((name) => !have.includes(name)) } : {}) });
    }
    return reply(404, "404");
  };
}

test("--iconify checks each icon in the set's own list and --thiings each picture's page", async () => {
  const args = parseArgs(["--iconify", "uix:home,heart,homes", "--thiings", "piggy-bank,unicorn-rocket"]);
  assert.deepEqual(args.iconify, [{ prefix: "uix", names: ["home", "heart", "homes"] }]);
  assert.deepEqual(args.thiings, [{ slugs: ["piggy-bank", "unicorn-rocket"] }]);
  const result = await checkAssets({ ...args, fetcher: iconNetwork() });
  assert.deepEqual(result.lines, [
    "OK       icon uix:home  https://api.iconify.design/uix/home.svg",
    "OK       icon uix:heart  https://api.iconify.design/uix/heart.svg",
    "MISSING  icon uix:homes: nearest home, house",
    "OK       picture thiings piggy-bank  https://thiings-assets.com/i/PIG/320.webp",
    "MISSING  picture thiings unicorn-rocket: thiings.co has no thing of that name",
  ]);
  assert.equal(result.last, "ASSETS FAIL (2 missing)");
  const pass = await checkAssets({ ...parseArgs(["--iconify", "uix:home"]), fetcher: iconNetwork() });
  assert.equal(pass.last, "ASSETS PASS (1 checked)");
  const gone = await checkAssets({ ...parseArgs(["--iconify", "nosuch:home"]), fetcher: iconNetwork() });
  assert.deepEqual(gone.lines, ["MISSING  icon set nosuch: Iconify has no such set"]);
  const down = await checkAssets({ ...parseArgs(["--iconify", "uix:home", "--thiings", "piggy-bank"]), fetcher: iconNetwork({ down: true }) });
  assert.equal(down.code, 2);
  assert.match(down.last, /^ASSETS UNCHECKED \(2 item\(s\)/);
  assert.match(parseArgs(["--iconify", "uix"]).error, /write <prefix>:<name>,<name>/);
});

/* ------------------------------------------------------------------ the characters the product shows */

test("a font file's characters are read from its cmap, as TrueType and as WOFF2", () => {
  for (const woff2 of [false, true]) {
    const has = fontCharacters(fixtureFont("$0123456789.,₴", { woff2 }));
    assert.equal(has(0x20b4), true, `₴ in ${woff2 ? "WOFF2" : "TrueType"}`);
    assert.equal(has("5".codePointAt(0)), true);
    assert.equal(has("Є".codePointAt(0)), false);
    assert.equal(fontCharacters(fixtureFont("$0123456789.,", { woff2 }))(0x20b4), false, `no ₴ in ${woff2 ? "WOFF2" : "TrueType"}`);
  }
  assert.equal(fontCharacters(Buffer.from("not a font")), null);
});

test("the characters asked of a font leave out emoji, spaces and joiners, and keep signs, digits and letters", () => {
  const chars = charactersOf(["🛒 Groceries", "☕", "🎟️", "41.45 ₴", "ЄСВ"]);
  assert.deepEqual([...chars.keys()].map((cp) => String.fromCodePoint(cp)).join(""), "Groceis41.5₴ЄСВ");
  assert.equal(chars.get(0x20b4), "41.45 ₴");
  assert.deepEqual(unicodeRanges("U+0460-052F, U+20B4, U+4??"), [[0x460, 0x52f], [0x20b4, 0x20b4], [0x400, 0x4ff]]);
});

/** Google Fonts as a browser sees it: Lobster ships the hryvnia sign in a split file, Figtree has no file for it. */
function glyphNetwork() {
  const files = { "lobster-latin.woff2": fixtureFont("$0123456789.,", { woff2: true }), "lobster-ext.woff2": fixtureFont("₴Є", { woff2: true }), "figtree.woff2": fixtureFont("$0123456789.,", { woff2: true }) };
  const face = (family, weight, file, range) =>
    `@font-face { font-family: '${family}'; font-style: normal; font-weight: ${weight}; src: url(https://fonts.gstatic.com/${file}) format('woff2'); unicode-range: ${range}; }`;
  const base = network();
  return async (address, init) => {
    const url = new URL(address);
    if (url.host === "fonts.gstatic.com") return { status: 200, arrayBuffer: async () => files[url.pathname.slice(1)] };
    if (url.host === "fonts.googleapis.com" && init?.headers?.["user-agent"]) {
      const family = url.searchParams.get("family").split(":")[0];
      const css =
        family === "Lobster"
          ? face("Lobster", 400, "lobster-latin.woff2", "U+0000-00FF") + face("Lobster", 400, "lobster-ext.woff2", "U+0400-045F, U+20B4")
          : face("Figtree", 400, "figtree.woff2", "U+0000-00FF, U+20AC") + face("Figtree", 700, "figtree.woff2", "U+0000-00FF, U+20AC");
      return { status: 200, text: async () => css };
    }
    return base.fetcher(address, init);
  };
}

test("a font without a character the product shows fails the assets check; a fallback that has it passes", async () => {
  const chars = charactersOf(["41.45 ₴"]);
  const fails = await checkAssets({ ...parseArgs(["--font", "Figtree:400;700"]), chars, fetcher: glyphNetwork() });
  assert.equal(fails.code, 1);
  assert.match(fails.last, /^ASSETS FAIL \(1 missing\)/);
  assert.ok(
    fails.lines.includes(
      'MISSING  font Figtree 400;700: Figtree has no ₴ (U+20B4), which the product shows in amounts ("41.45 ₴"): pick a font that has it, or name a fallback the look sets for that sign only',
    ),
    fails.lines.join("\n"),
  );
  const passes = await checkAssets({ ...parseArgs(["--font", "Lobster:400"]), chars, fetcher: glyphNetwork() });
  assert.equal(passes.code, 0, passes.lines.join("\n"));
  assert.ok(passes.lines.some((line) => /^OK +font Lobster 400 +draws all 5 characters/.test(line)));
  const fallback = await checkAssets({ ...parseArgs(["--font", "Figtree:400;700", "--fallback", "Lobster:400"]), chars, fetcher: glyphNetwork() });
  assert.equal(fallback.code, 0, fallback.lines.join("\n"));
  const unread = await checkAssets({ ...parseArgs(["--font", "Figtree:400"]), chars, fetcher: async (address, init) => (new URL(address).host === "fonts.gstatic.com" ? { status: 503 } : glyphNetwork()(address, init)) });
  assert.equal(unread.code, 2, "a font file that could not be read is unchecked, never missing");
  assert.match(parseArgs(["--fallback", "Lobster:400", "--icons", "a@1:b"]).error, /name the --font too/);
});

test("the product's characters come from the captured frames of its own screens, never a direction's option frames", () => {
  const root = mkdtempSync(path.join(tmpdir(), "glyphs-"));
  mkdirSync(path.join(root, "design-canvas", "shots", "home"), { recursive: true });
  writeFileSync(
    path.join(root, "design-canvas", "shots", "home", "manifest.json"),
    JSON.stringify({ shots: [{ url: "/", words: ["₴ 12"], controls: ["Save"] }, { url: "/?explore=home/a/1-x", option: "a", words: ["→ Ω"] }] }),
  );
  const { chars, frames } = productCharacters(root);
  assert.equal(frames, 1);
  assert.equal([...chars.keys()].map((cp) => String.fromCodePoint(cp)).join(""), "₴12Save");
});
