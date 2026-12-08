/* An option of several states with reference pictures wider than its phone frame: every picture is drawn at the frames' scale and
   never wider than the frame, and the option's state frames sit side by side at the normal frame gap, wherever its pictures end. */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import esbuild from "esbuild";

const SKILL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const dir = mkdtempSync(path.join(os.tmpdir(), "dc-r37-xrefs-"));
after(() => rmSync(dir, { recursive: true, force: true }));

const out = path.join(dir, "graph-layout.mjs");
await esbuild.build({ entryPoints: [path.join(SKILL, "core", "graph-layout.ts")], bundle: true, format: "esm", platform: "node", outfile: out, logLevel: "silent" });
const { layoutExplorations } = await import(pathToFileURL(out).href);

/* A phone screen kept at the phone's pixel density: twice the frame's 390 points. */
const dense = (name) => ({ file: `references/${name}.png`, w: 786, h: 1704, of: "Product page" });
const phone = (id, label, extra = {}) => ({ id, label, note: id, route: `/${id}`, redesigns: null, device: "phone", viewport: { w: 390, h: 844 }, ...extra });

const declaration = (screens) => ({
  title: "Test",
  note: "Test",
  viewport: { w: 1440, h: 900 },
  frameScale: 0.8,
  flows: [],
  explorations: [{ id: "gallery", surface: "Share page", title: "Share page", note: "", screens }],
});

const option = (id, refs) => [
  phone(id, `Option ${id}`, { references: refs }),
  phone(`${id}-photo`, "Second item", { under: id }),
  phone(`${id}-more`, "Last item", { under: id }),
];

test("an option's references are never wider than its frame, and its state frames sit at the normal gap", () => {
  const refs = [dense("a-1"), dense("a-2"), dense("a-3")];
  const layout = layoutExplorations(declaration([...option("one", refs), ...option("two", refs)]));
  const nodes = layout.groups.flatMap((group) => group.nodes);
  for (const id of ["one", "two"]) {
    const row = [id, `${id}-photo`, `${id}-more`].map((one) => nodes.find((node) => node.screen.id === one));
    const frameW = row[0].w;
    assert.equal(frameW, 312);
    assert.equal(row[0].references.length, 3);
    for (const tile of row[0].references) assert.ok(tile.w <= frameW, `a reference ${tile.w} wide stands above a frame ${frameW} wide`);
    /* The frames' scale: a picture is only ever shrunk to the frame, by the same factor in both directions. */
    for (const tile of row[0].references) assert.equal(tile.h, Math.round(1704 * (frameW / 786)));
    const gaps = row.slice(1).map((node, at) => node.x - (row[at].x + row[at].w));
    assert.deepEqual(gaps, [150, 150], `the state frames stand ${gaps.join(" and ")} apart`);
    /* The pictures still sit above the option's first frame, starting at its left edge. */
    assert.equal(row[0].references[0].x, 0);
  }
  /* The section is as wide as its widest content: the frames, or the pictures where they reach further. */
  const group = layout.groups[0];
  const one = nodes.find((node) => node.screen.id === "one");
  const picturesEnd = one.x + Math.max(...one.references.map((tile) => tile.x + tile.w));
  const framesEnd = Math.max(...nodes.map((node) => node.x + node.w));
  assert.ok(group.box.w >= Math.max(picturesEnd, framesEnd));
});

test("an option with fewer frames than pictures keeps its pictures inside the section", () => {
  const refs = [dense("b-1"), dense("b-2"), dense("b-3"), dense("b-4")];
  const layout = layoutExplorations(declaration([...option("one", refs), phone("solo-a", "A"), phone("solo-a-2", "A2", { under: "solo-a" })]));
  const one = layout.groups[0].nodes.find((node) => node.screen.id === "one");
  const picturesEnd = one.x + Math.max(...one.references.map((tile) => tile.x + tile.w));
  assert.ok(layout.groups[0].box.w >= picturesEnd, `pictures end at ${picturesEnd}, the section at ${layout.groups[0].box.w}`);
});
