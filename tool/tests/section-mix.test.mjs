/**
 * A section of Grouped Screens holds versions of one thing (SKILL.md, "One canvas per page"). Frames written by hand name their
 * section themselves, and one section could gather a page's states and every sheet and dialog opened from it. The check names
 * such a section in the run's closing notes: which section, on which device, how many frames, which different things it mixes
 * (read from the explorer's stateKind and surface, else from the first press that opens something) and what to split it into.
 *
 *   node --test tool/tests/section-mix.test.mjs
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

import { mixedSections, mixLine, PAGE, sectionMixNotes, surfaceOf } from "../section-mix.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

const frame = (id, label, steps = [], extra = {}) => ({ id, label, route: "/items/7", kind: "Item Details", steps, view: "flow", ...extra });
const press = (target, extra = {}) => ({ click: target, ...extra });

/** One page's frames under one kind: its states, its tabs, and every sheet and dialog opened from it. */
function onePage(device) {
  const at = (id) => (device === "phone" ? `${id}-phone` : id);
  const on = (extra = {}) => ({ ...(device === "phone" ? { device: "phone" } : {}), ...extra });
  return [
    frame(at("rest"), "Item Details", [], on()),
    frame(at("loading"), "Item Details, loading", [], on({ state: "loading" })),
    frame(at("failed"), "Item Details, failed", [], on({ state: "failed" })),
    frame(at("tab-history"), "History tab", [press("History", { role: "tab" })], on()),
    frame(at("tab-notes"), "Notes tab", [press('css=[data-panel-tab="notes"]')], on()),
    frame(at("size"), "Size sheet", [press("Size")], on()),
    frame(at("size-long"), "Size sheet, a long list", [press("Size"), { fill: "Search sizes", with: "extra" }], on()),
    frame(at("size-none"), "Size sheet, nothing found", [press("Size"), { fill: "Search sizes", with: "zz" }], on()),
    frame(at("kind"), "Kind sheet", [press("css=[data-field=\"kind\"] button")], on()),
    frame(at("kind-new"), "Kind sheet, a new kind", [press("css=[data-field=\"kind\"] button"), press("New kind")], on()),
    frame(at("about"), "About sheet", [press("About")], on()),
    frame(at("money"), "Money sheet", [{ waitFor: "css=main" }, press("Money")], on()),
    frame(at("remove"), "Remove dialog", [press("More"), press("Remove")], on()),
    frame(at("remove-sure"), "Remove dialog, sure", [press("More"), press("Remove"), press("Yes")], on()),
  ];
}

test("what a frame shows: the explorer's surface, else its first press that opens something, on its page", () => {
  assert.equal(surfaceOf(frame("a", "a")), PAGE);
  assert.equal(surfaceOf(frame("a", "a", [press("History", { role: "tab" })])), PAGE, "a tab is the page itself");
  assert.equal(surfaceOf(frame("a", "a", [press('css=[role="radio"][value="2"]')])), PAGE, "a choice is the page itself");
  assert.equal(surfaceOf(frame("a", "a", [{ fill: "Name", with: "x" }])), PAGE, "typing is the page itself");
  assert.equal(surfaceOf(frame("a", "a", [press("Size")])), surfaceOf(frame("b", "b", [press("Size"), press("Large")])), "one sheet, two versions");
  assert.notEqual(surfaceOf(frame("a", "a", [press("Size")])), surfaceOf(frame("b", "b", [press("Size")], { route: "/orders/7" })), "the same control on another page");
  assert.equal(surfaceOf(frame("a", "a", [press("Size")])), surfaceOf(frame("b", "b", [press("Size")], { route: "/items/12" })), "another record of the same page");
  assert.equal(surfaceOf(frame("a", "a", [press("Size")], { stateKind: "page" })), PAGE, "the explorer's own reading wins");
  assert.equal(surfaceOf(frame("a", "a", [], { stateKind: "dialog", surface: "Size" })), "surface:size");
});

test("a page's states and every sheet and dialog in one section are named once per device, with what to split them into", () => {
  const screens = [...onePage("desktop"), ...onePage("phone")];
  const mixes = mixedSections(screens);
  assert.deepEqual(
    mixes.map((one) => [one.kind, one.device, one.frames, one.surfaces.map((each) => `${each.name}:${each.frames}`)]),
    ["desktop", "phone"].map((device) => [
      "Item Details",
      device,
      14,
      ["Item Details:5", "Size sheet:3", "Kind sheet:2", "About sheet:1", "Money sheet:1", "Remove dialog:2"],
    ]),
  );
  const line = mixLine(mixes[0]);
  assert.equal(
    line,
    'section "Item Details" (desktop) holds 14 frames of 6 different things: "Item Details" (5), "Size sheet" (3), "Kind sheet" (2), "About sheet" (1), "Money sheet" (1), "Remove dialog" (2). ' +
      'A section holds versions of one thing: give each its own `kind`, "Item Details" for the page itself (5), "Item Details: Size sheet", "Item Details: Kind sheet", "Item Details: Remove dialog", one set for the 2 surface(s) shown once',
  );
  assert.ok(!/[–—]/.test(line));
});

test("a page with its states, one sheet in its versions, and a set of things shown once pass", () => {
  const page = onePage("desktop");
  const pick = (...ids) => page.filter((one) => ids.includes(one.id));
  assert.deepEqual(mixedSections(pick("rest", "loading", "failed", "tab-history", "tab-notes")), [], "the page itself");
  assert.deepEqual(mixedSections(pick("size", "size-long", "size-none").map((one) => ({ ...one, kind: "Size sheet" }))), [], "one sheet");
  assert.deepEqual(mixedSections(pick("size", "kind", "about", "money", "remove")), [], "a set, each once");
  assert.deepEqual(mixedSections(pick("rest", "loading", "size", "size-long")).length, 1, "the page and one sheet shown twice");
});

test("the explorer's own frames, an option, an edge case of a journey and a fold's twin are not counted", () => {
  const page = onePage("desktop");
  assert.deepEqual(mixedSections(page, { explorer: new Set(page.map((one) => one.id)) }), [], "the explorer names its sections by this rule");
  assert.deepEqual(mixedSections(page.map((one) => (one.id.startsWith("size") ? { ...one, flowOnly: true } : one))).length, 1, "still the page and two others");
  assert.deepEqual(mixedSections(page.filter((one) => !one.id.startsWith("kind") && !one.id.startsWith("remove")).map((one) => (one.id.startsWith("size") ? { ...one, view: "exploration" } : one))), []);
  /* One state on a foldable phone's two folds is one state. */
  const folds = ["rest", "loading", "size"].flatMap((id) => [
    frame(`${id}-u`, id, id === "size" ? [press("Size")] : [], { device: "phone", fold: "unfolded" }),
    frame(`${id}-f`, id, id === "size" ? [press("Size")] : [], { device: "phone", fold: "folded" }),
  ]);
  assert.deepEqual(mixedSections(folds), [], "the sheet is shown once, on two folds");
});

test("the closing notes read the explorer's output for the canvas and leave its frames out", () => {
  const canvasDir = mkdtempSync(path.join(tmpdir(), "canvas-section-mix-"));
  made.push(canvasDir);
  const page = onePage("desktop");
  assert.equal(sectionMixNotes({ canvasDir, slug: "shop", screens: page }).length, 1, "no explorer output: every frame is written by hand");
  mkdirSync(path.join(canvasDir, "generated"), { recursive: true });
  writeFileSync(path.join(canvasDir, "generated", "shop.json"), JSON.stringify({ flows: [{ id: "page-items", screens: page.slice(0, 10).map(({ id }) => ({ id })) }] }));
  assert.deepEqual(sectionMixNotes({ canvasDir, slug: "shop", screens: page }), [], "the frames left by hand are a set and one dialog");
});

test("the check prints the notes in its closing list", () => {
  const source = readFileSync(path.join(HERE, "..", "check-canvas.mjs"), "utf8");
  assert.match(source, /import \{ sectionMixNotes \} from "\.\/section-mix\.mjs";/);
  assert.match(source, /notes\.push\(\.\.\.sectionMixNotes\(\{ canvasDir: CANVAS_DIR, slug: canvasSlug, screens: allScreens \}\)\)/);
});
