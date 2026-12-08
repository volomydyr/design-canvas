/**
 * What the canvas shows of each page, for the opening question (explore-estimate.mjs `pagesShown`; explore-map.mjs --estimate):
 *   - each canvas's frame at rest is weighed against the app's own empty data-state frames, the most content first;
 *   - a page whose picture weighs about what an empty state weighs is marked, so it is never proposed as the main page;
 *   - pressed frames, data states and an exploration's option frames are never taken as a page at rest;
 *   - --estimate prints the list after the estimate, with each page's picture and the rule for the main page.
 *   - the opening page is the main page (part 1) only when it is not marked empty; else the first page confirmed after it.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

import { pagesShown } from "../explore-estimate.mjs";

const TOOL = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "explore-map.mjs");
const made = [];
after(() => made.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

const json = (file, value) => {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(value));
};

/** A canvas per page: its frames (`[id, bytes, screen]`) in the manifest, and the explorer's screens when `screen` is given. */
function app(pages) {
  const root = mkdtempSync(path.join(tmpdir(), "main-page-"));
  made.push(root);
  const canvas = path.join(root, "design-canvas");
  for (const [slug, frames, { explored = true } = {}] of pages) {
    json(path.join(canvas, "shots", slug, "manifest.json"), {
      shots: frames.map(([id, bytes]) => ({ screenId: id, url: `/${slug}`, file: `${id}.webp`, w: 1440, h: 900, bytes })),
    });
    if (explored) json(path.join(canvas, "generated", `${slug}.json`), { flows: [{ screens: frames.map(([id, , screen]) => ({ id, route: `/${slug}`, steps: [], ...screen })) }] });
  }
  return { root, canvas };
}

const EMPTY = { network: [{ answer: "/api/list", data: [] }], dataState: "empty" };
const LOADING = { network: [{ hold: "/api/list" }], dataState: "loading" };
const PRESSED = { steps: [{ click: "Add" }] };

test("the page with the most real content comes first; a page that weighs what an empty state weighs is marked", () => {
  const { canvas } = app([
    ["dashboard", [["dashboard", 12_800]]],
    ["overview", [["overview", 38_000], ["overview-filter", 60_000, PRESSED]]],
    ["sites", [["sites", 23_000], ["sites-empty", 12_000, EMPTY], ["sites-loading", 9_000, LOADING]]],
    ["links", [["links", 21_000], ["links-empty", 11_000, EMPTY]]],
    ["pixels", [["pixels", 17_000], ["pixels-empty", 12_400, EMPTY]]],
  ]);
  const { pages, emptyWeight } = pagesShown({ canvasDir: canvas });
  assert.ok(emptyWeight > 0);
  assert.deepEqual(pages.map((one) => one.canvas), ["overview", "sites", "links", "pixels", "dashboard"]);
  assert.equal(pages[0].frame, "overview", "a pressed frame is not the page at rest");
  assert.equal(pages[1].frame, "sites", "a data state is not the page at rest");
  assert.deepEqual(pages.filter((one) => one.empty).map((one) => one.canvas), ["dashboard"]);
  assert.ok(pages[0].ratio > 3);
});

test("with no empty state photographed the pages are ranked and none is marked; an exploration's own canvas is skipped", () => {
  const { canvas } = app([
    ["home", [["home", 30_000]]],
    ["settings", [["settings", 10_000]], { explored: false }],
    ["website", [["overview-1-linear", 90_000]], { explored: false }],
  ]);
  mkdirSync(path.join(canvas, "project", "explore", "website"), { recursive: true });
  const { pages, emptyWeight } = pagesShown({ canvasDir: canvas });
  assert.equal(emptyWeight, null);
  assert.deepEqual(pages.map((one) => one.canvas), ["home", "settings"], "a hand-written canvas counts by its first frame");
  assert.ok(pages.every((one) => !one.empty && one.ratio === null));
});

test("--estimate prints the pages with their pictures and the rule for the main page", () => {
  const { root } = app([
    ["dashboard", [["dashboard", 12_800]]],
    ["overview", [["overview", 38_000]]],
    ["sites", [["sites", 23_000], ["sites-empty", 12_000, EMPTY]]],
  ]);
  const out = spawnSync(process.execPath, [TOOL, "--canvas", "redesign", "--estimate", "--pages", "3", "--directions", "3", "--project", root], { cwd: root, encoding: "utf8" });
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stdout, /What the canvas shows of each page in today's data, the most content first/);
  const overview = out.stdout.indexOf("  overview /overview:");
  const dashboard = out.stdout.indexOf("  dashboard /dashboard: as little as an empty state, design-canvas/shots/dashboard/dashboard.webp");
  assert.ok(overview > 0 && dashboard > overview, out.stdout);
  assert.match(out.stdout, /never from its name\. The main page you propose is the one with the most of the product's real content/);
  assert.match(out.stdout, /is never the main page: list it later, said plainly as empty now/);
});

test("an opening page that shows as little as an empty state is not the main page", async () => {
  const { mainPageOf } = await import("../explore-map.mjs");
  const page = (id, route, steps = []) => ({ id, today: { route, steps } });
  const pages = [page("start", "/"), page("finish", "/done"), page("archive", "/archive")];
  assert.equal(mainPageOf(pages, { empty: new Set() }).id, "start", "the opening page with content");
  assert.equal(mainPageOf(pages, { empty: new Set(["/"]) }).id, "finish", "an empty opening page gives way to the first page confirmed after it");
  assert.equal(mainPageOf([page("finish", "/done"), page("start", "/")], { empty: new Set(["/"]) }).id, "finish");
  assert.equal(mainPageOf([page("start", "/")], { empty: new Set(["/"]) }).id, "start", "a single page stays the main page");
});

test("an empty opening page is not part 1: the plan check holds the first page after it to the main page's rules", async () => {
  const { DIRECTIONS, MAP, project, run } = await import("./directions-fixture.mjs");
  const root = project({ map: MAP, directions: DIRECTIONS });
  const canvas = path.join(root, "design-canvas");
  const shot = (slug, route, frames) => {
    json(path.join(canvas, "shots", slug, "manifest.json"), { shots: frames.map(([id, bytes]) => ({ screenId: id, url: route, file: `${id}.webp`, w: 1440, h: 900, bytes })) });
    json(path.join(canvas, "generated", `${slug}.json`), { flows: [{ screens: frames.map(([id, , screen]) => ({ id, route, steps: [], ...screen })) }] });
  };
  shot("home", "/", [["home", 30_000], ["home-empty", 12_000, EMPTY]]);
  shot("done", "/done", [["done", 36_000], ["done-empty", 11_800, EMPTY]]);
  const full = run(root, "--from-directions");
  assert.equal(full.status, 0, `an opening page with content stays the main page: ${full.stderr}`);
  shot("home", "/", [["home", 12_500], ["home-empty", 12_000, EMPTY]]);
  const empty = run(root, "--from-directions");
  assert.equal(empty.status, 1);
  assert.match(empty.stderr, /finish is the product's main page/);
  assert.doesNotMatch(empty.stderr, /start is the product's main page/);
});
