/**
 * Fonts, icons and pictures from other hosts, downloaded into the project once (explore-assets.mjs, outside-reads.mjs `saveParts`,
 * `servePart`'s kept copy): a later run, process or builder serves them from that copy and never asks the network again, and a
 * slow file is never a design fault in a look run (explore-look.mjs). A direction whose font does not draw a character the
 * product's screens show is named (`glyphLines`), unless its stack sets a loaded family after it that draws that character.
 *
 *   node --test tool/tests/explore-assets.test.mjs
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

const ROOT = mkdtempSync(path.join(tmpdir(), "canvas-explore-assets-"));
process.env.CANVAS_OUTSIDE_RUN = "assets-run";
const { KEPT_RUN, cutAddresses, cutLine, isOutsideFaultLine, keptAnswer, lastingPart, saveParts, servePart, storedRuns, stylesheetUrls } = await import("../outside-reads.mjs");
const { fontStacks, glyphLines, outsideAddresses, saveExploration } = await import("../explore-assets.mjs");
const { fixtureFont } = await import("./fixture-font.mjs");
const { craftFixLines, lookRun, UNCHECKED_CODE } = await import("../explore-look.mjs");

test.after(() => rmSync(ROOT, { recursive: true, force: true }));

const CSS2 = "https://fonts.googleapis.com/css2?family=Manrope:wght@400;700&display=swap";
const WOFF = "https://fonts.gstatic.com/s/manrope/v15/abc.woff2";
const ICON = "https://cdn.jsdelivr.net/npm/iconoir@7.12.2/icons/regular/wallet.svg";

/** A stand-in for fetch: answers from a table, counts every request. */
function fakeFetch(table) {
  const asked = [];
  const fetcher = async (url) => {
    asked.push(url);
    const hit = table[url];
    if (!hit) return new Response("nope", { status: 404 });
    if (hit === "hang") throw new Error("The operation was aborted due to timeout");
    return new Response(hit.body, { status: 200, headers: { "content-type": hit.type } });
  };
  return { fetcher, asked };
}

test("what does not change is kept for the project; an unpinned script is not", () => {
  assert.equal(lastingPart(CSS2), true);
  assert.equal(lastingPart(WOFF), true);
  assert.equal(lastingPart(ICON), true);
  assert.equal(lastingPart("https://cdn.jsdelivr.net/npm/chart.js@4.4.1/dist/chart.umd.min.js"), true);
  assert.equal(lastingPart("https://cdnjs.cloudflare.com/ajax/libs/d3/7.8.5/d3.min.js"), true);
  assert.equal(lastingPart("https://cdn.jsdelivr.net/npm/chart.js@latest/dist/chart.umd.min.js"), false);
  assert.equal(lastingPart("https://cdn.tailwindcss.com/"), false);
  assert.equal(lastingPart("https://api.example.com/rates", "script"), false);
  assert.equal(lastingPart("https://api.example.com/rates"), false, "data a page reads");
  assert.equal(lastingPart("https://cdn.hugeicons.com/font/hgi-stroke-rounded.css"), true, "an icon font's stylesheet");
  assert.equal(lastingPart("https://api.iconify.design/ph.css?icons=wallet,plus"), true, "an icon service");
  assert.equal(lastingPart("https://api.example.com/avatar", "image"), true);
});

test("the addresses of an exploration's files: lasting ones, each once, never a folder or a half-built address", () => {
  const found = outsideAddresses([
    `@import url("${CSS2}");`,
    `const base = "https://cdn.jsdelivr.net/npm/mingcute_icon@2.9.72/svg/"; const one = \`https://cdn.jsdelivr.net/npm/x@1.0.0/\${name}.svg\`;`,
    `<img src="${ICON}"> <img src="${ICON}"> xmlns="http://www.w3.org/2000/svg" fetch("https://api.example.com/rates")`,
  ]);
  assert.deepEqual(found.sort(), [CSS2, ICON].sort());
  assert.deepEqual(stylesheetUrls(`src: url(${WOFF}) format('woff2'); src: url(data:font/woff2;base64,AA)`, CSS2), [WOFF]);
});

test("saved once with a font stylesheet's own files; a second save asks the network for nothing", async () => {
  const root = path.join(ROOT, "store-a");
  const { fetcher, asked } = fakeFetch({
    [CSS2]: { body: `@font-face { src: url(${WOFF}) format('woff2'); }`, type: "text/css; charset=utf-8" },
    [WOFF]: { body: "wOF2", type: "font/woff2" },
    [ICON]: { body: "<svg/>", type: "image/svg+xml" },
  });
  const first = await saveParts([CSS2, ICON], { root, fetcher });
  assert.deepEqual(first.saved.sort(), [CSS2, ICON, WOFF].sort());
  assert.equal(first.failed.length, 0);
  assert.equal(Buffer.from(keptAnswer(WOFF, root).body, "base64").toString(), "wOF2");
  assert.equal(keptAnswer(WOFF, root).headers["access-control-allow-origin"], "*");
  const again = await saveParts([CSS2, ICON], { root, fetcher });
  assert.equal(again.saved.length, 0);
  assert.equal(asked.length, 3, "nothing asked twice");
  assert.ok(readdirSync(root).includes(KEPT_RUN));
  assert.ok(!storedRuns(root).includes(KEPT_RUN), "the kept copy is never rotated away as an old run");
});

test("a host that does not answer is a failed line, never a throw", async () => {
  const root = path.join(ROOT, "store-b");
  const { fetcher } = fakeFetch({ [ICON]: "hang" });
  const result = await saveParts([ICON], { root, fetcher });
  assert.equal(result.failed.length, 1);
  assert.equal(keptAnswer(ICON, root), null);
  const { fetcher: again, asked } = fakeFetch({ [ICON]: { body: "<svg/>", type: "image/svg+xml" } });
  const soon = await saveParts([ICON], { root, fetcher: again });
  assert.equal(asked.length, 0, "a host that just failed is not asked again on the next look run");
  assert.match(soon.failed[0].why, /not tried again yet/);
});

test("a page part kept for the project is served from the copy, with no fetch at all", async () => {
  const root = path.join(ROOT, "store-c");
  const { fetcher } = fakeFetch({ [ICON]: { body: "<svg/>", type: "image/svg+xml" } });
  await saveParts([ICON], { root, fetcher });
  let fulfilled = null;
  let fetched = false;
  const route = {
    request: () => ({ url: () => ICON, method: () => "GET", resourceType: () => "image", headers: () => ({ origin: "http://localhost:3000" }) }),
    fetch: async () => {
      fetched = true;
      throw new Error("no network in this test");
    },
    fulfill: async (answer) => (fulfilled = answer),
    abort: async () => assert.fail("not aborted"),
    fallback: async () => assert.fail("not sent on"),
  };
  await servePart(route, undefined, { kept: root, cutoffMs: 50 });
  assert.equal(fetched, false);
  assert.equal(fulfilled.body.toString(), "<svg/>");
});

test("a whole exploration's files are scanned and saved into its project", async () => {
  const project = path.join(ROOT, "project");
  const canvasDir = path.join(project, "design-canvas");
  const page = path.join(canvasDir, "project", "explore", "home", "budget");
  mkdirSync(page, { recursive: true });
  mkdirSync(path.join(project, "src", "looks"), { recursive: true });
  writeFileSync(path.join(page, "1-ledger.tsx"), `export const look = "ledger";\n`);
  writeFileSync(path.join(project, "src", "looks", "ledger.css"), `@import url("${CSS2}");\n.i { mask: url(${ICON}); }\n`);
  const { fetcher, asked } = fakeFetch({
    [CSS2]: { body: `@font-face { src: url(${WOFF}); }`, type: "text/css" },
    [WOFF]: { body: "wOF2", type: "font/woff2" },
    [ICON]: { body: "<svg/>", type: "image/svg+xml" },
  });
  const line = await saveExploration({ root: project, canvasDir, slug: "home", fetcher });
  assert.match(line, /^ASSETS SAVED \(3 new, 0 already in the project\)$/);
  assert.equal(asked.length, 3);
  assert.match(await saveExploration({ root: project, canvasDir, slug: "home", fetcher }), /^ASSETS SAVED \(0 new, 3 already in the project\)$/);
});

test("a slow outside file is never a line to fix, and a look whose retry still lacks it is unchecked, not failed", async () => {
  const slow = `craft-check: ${cutLine(ICON)}`;
  assert.equal(isOutsideFaultLine(slow), true);
  assert.deepEqual(craftFixLines({ code: 0, stdout: `${slow}\nCRAFT PASS`, stderr: "" }), []);

  const project = path.join(ROOT, "look");
  const canvasDir = path.join(project, "design-canvas");
  mkdirSync(path.join(canvasDir, "rounds"), { recursive: true });
  const calls = [];
  const lines = [];
  let cutSaves = 0;
  const run = async (_command, args) => {
    calls.push(args[0]);
    return { code: 0, stdout: `${slow}\nCRAFT PASS`, stderr: "" };
  };
  const result = await lookRun({
    root: project,
    canvasDir,
    slug: "home",
    id: "1-ledger",
    run,
    ready: () => true,
    say: (line) => lines.push(line),
    pictures: () => [],
    foundation: async () => [],
    drawn: async () => [],
    save: async () => "",
    saveCut: async () => {
      cutSaves += 1;
      return {};
    },
    passed: () => assert.fail("never passed"),
  });
  assert.equal(calls.filter((one) => /craft-check/.test(one)).length, 2, "run once more from the project's copy");
  assert.equal(result.code, UNCHECKED_CODE);
  assert.match(result.last, /^LOOK UNCHECKED \(1-ledger: .*not the design's fault/);
  assert.equal(result.fixes.length, 0);
  assert.equal(cutSaves, 1, "what was cut is downloaded before the retry");
});

test("a run's cut addresses are read back whole, each once", () => {
  const root = path.join(ROOT, "cut");
  mkdirSync(path.join(root, "run-x"), { recursive: true });
  writeFileSync(path.join(root, "run-x", "cut.txt"), `${CSS2}\n${ICON}\n${CSS2}\n`);
  assert.deepEqual(cutAddresses(root, "run-x"), [CSS2, ICON]);
  assert.deepEqual(cutAddresses(root, "run-none"), []);
});

test("a direction's font without a character the product shows is named; a fallback the stack sets for that sign passes", async () => {
  const root = mkdtempSync(path.join(tmpdir(), "glyph-look-"));
  const canvasDir = path.join(root, "design-canvas");
  mkdirSync(path.join(canvasDir, "shots", "home"), { recursive: true });
  mkdirSync(path.join(canvasDir, "project", "explore", "home", "budget"), { recursive: true });
  mkdirSync(path.join(root, "src", "looks", "fonts"), { recursive: true });
  writeFileSync(path.join(canvasDir, "shots", "home", "manifest.json"), JSON.stringify({ shots: [{ url: "/", words: ["Left", "41.45 ₴"], controls: [] }] }));
  writeFileSync(path.join(canvasDir, "project", "explore", "home", "budget", "1-night.js"), "export const look = 'night';");
  writeFileSync(path.join(root, "src", "looks", "fonts", "plain.ttf"), fixtureFont("Left41.5"));
  writeFileSync(path.join(root, "src", "looks", "fonts", "sign.woff2"), fixtureFont("₴", { woff2: true }));
  const face = (family, file, range = "") => `@font-face { font-family: '${family}'; src: url(./fonts/${file}); ${range} }`;
  const sheet = path.join(root, "src", "looks", "night.css");
  const sheets = async () => [sheet];
  writeFileSync(sheet, `${face("Plain", "plain.ttf")} :root { --f: 'Plain', system-ui, sans-serif; } body { font-family: var(--f); }`);
  assert.deepEqual(fontStacks([`:root { --f: 'Plain', system-ui; } body { font-family: var(--f); }`]), [["plain", "system-ui"]]);
  assert.deepEqual(await glyphLines({ root, canvasDir, slug: "home", direction: "1-night", sheets }), [
    'Plain has no ₴ (U+20B4), which the product shows in amounts ("41.45 ₴"): pick a font that has it, or name a fallback the look sets for that sign only',
  ]);
  writeFileSync(sheet, `${face("Plain", "plain.ttf")} ${face("Sign", "sign.woff2", "unicode-range: U+20B4;")} body { font-family: 'Plain', 'Sign', system-ui; }`);
  assert.deepEqual(await glyphLines({ root, canvasDir, slug: "home", direction: "1-night", sheets }), []);
  rmSync(root, { recursive: true, force: true });
});
