/**
 * A prop whose declared type is data is drawn with sample data built from that type, and whether a part has no data to show is
 * read from its props and samples, never from its name.
 */
import assert from "node:assert/strict";
import test from "node:test";

import { dataFromType, noDataWhy, propsOf, sampleCode, sampleOf } from "../code-system.mjs";

const read = (text, part) => propsOf(text, part, "part.tsx");

test("a chart's list of dated values gets 7 or more records with varied numbers", () => {
  const text = "export function LineChart({ data }: { data: { date: string; value: number }[] }) { return null; }";
  const sample = sampleOf({ part: "LineChart", job: null, read: read(text, "LineChart"), types: text });
  const rows = sample.variants[0].props.data;
  assert.ok(rows.length >= 7 && rows.length <= 12);
  assert.ok(rows.every((one) => typeof one.date === "string" && !Number.isNaN(Date.parse(one.date))));
  assert.ok(new Set(rows.map((one) => one.date)).size === rows.length, "dates spread over recent days");
  assert.ok(new Set(rows.map((one) => one.value)).size > 3, "values vary");
  assert.ok(rows.every((one) => one.value > 0), "never zero");
  assert.equal(noDataWhy({ text, sample, read: read(text, "LineChart"), types: text }), null);
});

test("a heatmap's grid of numbers is filled", () => {
  const text = "export function Grid({ cells }: { cells: number[][] }) { return null; }";
  const grid = sampleOf({ part: "Grid", job: null, read: read(text, "Grid"), types: text }).variants[0].props.cells;
  assert.equal(grid.length, 7);
  assert.equal(grid[0].length, 24);
  assert.ok(new Set(grid.flat()).size > 3);
});

test("records named by a declared or imported type, nested lists, dates, percentages and maps", () => {
  const types = `
    export interface Annotation { id: string; date: Date; label: string; note?: string }
    export interface Marker { annotations: Annotation[]; x: number; y: number }
    interface Share { name: string; percent: number }
  `;
  const markers = dataFromType("Marker[]", types);
  assert.equal(markers.length, 7);
  assert.equal(markers[0].annotations.length, 3);
  assert.ok(markers[0].annotations[0].date.$date);
  assert.ok(!("note" in markers[0].annotations[0]), "an optional words field is left out");
  assert.match(sampleCode(markers, () => null), /new Date\("2026-11-\d\dT09:41:00\.000Z"\)/);
  assert.ok(dataFromType("Array<Share>", types).every((one) => one.percent >= 0 && one.percent <= 100));
  assert.equal(Object.keys(dataFromType("Record<string, number>", "")).length, 7);
  assert.equal(dataFromType("Unknown[]", types), null);
  /* Records of words alone (a menu's options) are not data. */
  assert.equal(dataFromType("{ id: string; label: string }[]", ""), null);
});

test("a part with no data-typed prop is untouched", () => {
  const text = "export function Tag({ label, tone }: { label: string; tone?: 'good' | 'bad'; items?: { id: string; label: string }[] }) { return null; }";
  const sample = sampleOf({ part: "Tag", job: null, read: read(text, "Tag"), types: text });
  assert.deepEqual(Object.keys(sample.variants[0].props), ["label"]);
  assert.equal(noDataWhy({ text, sample, read: read(text, "Tag"), types: text }), null);
});

test("no decision comes from a name: FooChart with no data prop is kept, a data prop left empty is named", () => {
  const plain = "export function FooChart({ title }: { title: string }) { return null; }";
  const sample = sampleOf({ part: "FooChart", job: null, read: read(plain, "FooChart"), types: plain });
  assert.equal(noDataWhy({ text: plain, sample, read: read(plain, "FooChart"), types: plain }), null);
  const typed = "interface Point { t: string; y: number }\nexport function Thing({ points }: { points: Point[] }) { return null; }";
  const emptied = { variants: [{ props: { points: [] } }] };
  assert.match(noDataWhy({ text: typed, sample: emptied, read: read(typed, "Thing"), types: typed }), /points is data no sample fills/);
});
