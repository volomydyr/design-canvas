/**
 * The explorer's pure parts (tool/explore-pages.mjs): the pages an app's route files name, which file draws an address, which
 * addresses are one page, and a data answer with nothing in it. No browser, no app.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

import { datedText, emptied, routeFiles, routeTable, sourceOf, templateOf } from "../explore-pages.mjs";

test("a date on screen moves with the clock, so it is never a claim: month names, day-first, ISO and slashes", () => {
  for (const text of ["Oct 21, 2026 — Oct 22, 2026", "Oct 23, 2026", "Sept 3", "21 October 2026", "2026-10-21", "10/21/2026", "Updated on Mar 4"])
    assert.ok(datedText(text), text);
  for (const text of ["Visitors", "Bounce rate", "Last 24 hours", "Octopus", "May the best win", "3 of 12", "Save Changes", "Version 2.1"])
    assert.ok(!datedText(text), text);
});

const root = mkdtempSync(path.join(tmpdir(), "explore-pages-"));
for (const file of [
  "src/app/page.tsx",
  "src/app/(main)/trips/page.tsx",
  "src/app/(main)/trips/new/page.tsx",
  "src/app/(main)/trips/[tripId]/page.tsx",
  "src/app/(main)/trips/[tripId]/days/[...rest]/page.tsx",
  "src/app/api/trips/route.ts",
  "src/app/design-canvas/page.tsx",
]) {
  mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  writeFileSync(path.join(root, file), "export default function Page() { return null; }\n");
}

test("the static pages come from the route files; groups vanish, dynamic, api and canvas folders do not count", () => {
  assert.deepEqual(routeFiles(root), ["/", "/trips", "/trips/new"]);
});

test("every address names the file that draws it, a static page before a dynamic one", () => {
  const table = routeTable(root);
  assert.equal(sourceOf(table, "/"), "src/app/page.tsx");
  assert.equal(sourceOf(table, "/trips/new"), "src/app/(main)/trips/new/page.tsx");
  assert.equal(sourceOf(table, "/trips/42?tab=days"), "src/app/(main)/trips/[tripId]/page.tsx");
  assert.equal(sourceOf(table, "/trips/42/days/3/morning"), "src/app/(main)/trips/[tripId]/days/[...rest]/page.tsx");
  assert.equal(sourceOf(table, "/nowhere"), null);
  /* A rewritten address is drawn by the page its end names. */
  assert.equal(sourceOf(table, "/groups/7/trips/new"), "src/app/(main)/trips/new/page.tsx");
});

test("addresses whose segments are ids are one page", () => {
  assert.equal(templateOf("/trips/7/days/9"), templateOf("/trips/8/days/3"));
  assert.equal(templateOf("/trips/1f0e7c2a-0000-4000-8000-000000000001"), "/trips/:id");
  assert.notEqual(templateOf("/trips/new"), templateOf("/trips/7"));
});

test("an empty answer keeps the shape: lists emptied, counts at zero, everything else as it was", () => {
  assert.deepEqual(emptied({ data: { trips: [{ id: 1 }], total: 4, title: "Mine" }, count: 2 }), { data: { trips: [], total: 0, title: "Mine" }, count: 0 });
});
