/**
 * Tests for what keeps a frame out of Changed Screens when nothing a reviewer would call a change happened: the product code a
 * stamp records (`productText` in pin-stamp.mjs), without the lines that exist only for the review.
 *
 *   node --test tool/tests/false-changed.test.mjs
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { productStamp, productText } from "../pin-stamp.mjs";

const PAGE = ['import { Card } from "./card";', "", "export function Page() {", "  return <Card />;", "}"].join("\n");

test("a review-only block is not product code: editing inside it leaves the product stamp as it was", () => {
  const withBlock = (inside) =>
    ['import { Card } from "./card";', "// design-canvas:local begin", ...inside, "// design-canvas:local end", "", "export function Page() {", "  return <Card />;", "}"].join("\n");
  const one = withBlock(['const pinned = readPin("a");']);
  const two = withBlock(['const pinned = readPin("b");', "const extra = 1;"]);
  assert.equal(productStamp(one), productStamp(two));
  assert.equal(productText(one), PAGE);
});

test("a block in JSX comment syntax and a one-line marker are review-only too; the product's own lines are kept", () => {
  const text = [
    "export function Page() {",
    "  return (",
    "    <main>",
    "      {/* design-canvas:local begin */}",
    "      <CanvasStatePin />",
    "      {/* design-canvas:local end */}",
    "      <h1>Tasks</h1>",
    '      <Probe id="x" /> {/* design-canvas:local */}',
    "    </main>",
    "  );",
    "}",
  ].join("\n");
  assert.equal(productText(text), ["export function Page() {", "  return (", "    <main>", "      <h1>Tasks</h1>", "    </main>", "  );", "}"].join("\n"));
});

test("an edit to the product's own code still moves the product stamp, inside a file that has a review-only block", () => {
  const block = ["// design-canvas:local begin", "const pinned = 1;", "// design-canvas:local end"];
  const before = [...block, "export const title = 'Tasks';"].join("\n");
  const after = [...block, "export const title = 'All Tasks';"].join("\n");
  assert.notEqual(productStamp(before), productStamp(after));
});

test("a begin with no end leaves the rest of the file in: an unfinished block is never taken as review-only", () => {
  const text = ["// design-canvas:local begin", "export const title = 'Tasks';"].join("\n");
  assert.equal(productText(text), "export const title = 'Tasks';");
});

test("a file with no block hashes exactly as before, so no stamp on record reads as product work after the update", () => {
  const text = ['import { CanvasStatePin } from "../design-canvas/project/canvas-state-pin"; // design-canvas:local', PAGE].join("\n");
  assert.equal(productText(text), PAGE);
});

test("a stylesheet's design-canvas:local block is not product code either", async () => {
  const { productText } = await import("../pin-stamp.mjs");
  const plain = ".a { color: red; }\n";
  const marked = `${plain}/* design-canvas:local begin */\n.canvas-only { display: none; }\n/* design-canvas:local end */\n`;
  assert.equal(productText(marked), productText(plain));
});
