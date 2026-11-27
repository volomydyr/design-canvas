/**
 * A flow of two or more screens with no edges and no `groupedOnly` is a set to compare the declaration leaves unsaid: the canvas
 * shows it under Grouped Screens only (`isJourney` in core/types.ts, `journeyFlow` here), and the preflight says so in one note,
 * never a problem, so a canvas declared this way keeps passing. The declaration is tool/tests/fixtures/edgeless-sets: two long
 * lists of phone pages after an explorer run that wrote no flows, read as the preflight reads it (dump-screens.mjs).
 *
 *   node --test tool/tests/edgeless-sets.test.mjs
 */
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

import { declarationFor, loadDeclarations } from "../declarations.mjs";
import { project } from "../dump-screens.mjs";
import { journeyFlow, lintAll, unsaidSetNotes } from "../preflight-rules.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const scratch = mkdtempSync(path.join(tmpdir(), "edgeless-sets-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

/** The fixture's declaration, read from a copy as the preflight reads it, and served in the dump's shape. */
async function fixture() {
  const canvasDir = path.join(scratch, "design-canvas");
  cpSync(path.join(HERE, "fixtures", "edgeless-sets", "design-canvas"), canvasDir, { recursive: true });
  const { declaration } = declarationFor(await loadDeclarations(canvasDir), "pages");
  return declaration;
}
const lines = (declaration) => lintAll(project(declaration), {});
const screen = (id) => ({ id, label: id, note: "n", route: `/${id}`, kind: "Pages" });

test("the preflight notes each list of screens with no edges and no mark, once, and refuses nothing for it", async () => {
  const declaration = await fixture();
  const lint = lines(declaration);
  const said = lint.notes.filter((one) => one.includes("Grouped Screens"));
  assert.deepEqual(said, [
    'flow "first-half" has 14 screens and no edges, so it is shown under Grouped Screens only, not in User Flows: `groupedOnly: true` on the flow states that',
    'flow "second-half" has 12 screens and no edges, so it is shown under Grouped Screens only, not in User Flows: `groupedOnly: true` on the flow states that',
  ]);
  for (const kind of ["declaration", "steps", "network"]) assert.ok(!lint[kind].some((one) => /first-half|second-half/.test(one)), `${kind}: ${lint[kind].join(" | ")}`);
  for (const one of said) assert.ok(!/[–—]/.test(one) && !one.includes("\n"), one);
});

test("a list that says what it is, a list of one, a journey and today's frames are not noted", async () => {
  const declaration = await fixture();
  const marked = { ...declaration, flows: declaration.flows.map((flow) => ({ ...flow, groupedOnly: true })) };
  assert.deepEqual(unsaidSetNotes(project(marked)), []);
  const others = {
    ...declaration,
    flows: [
      { id: "alone", title: "Alone", note: "n", screens: [screen("alone-1")], edges: [] },
      { id: "journey", title: "Journey", note: "n", screens: [screen("j-1"), screen("j-2")], edges: [{ from: "j-1", to: "j-2", label: "When it loads" }] },
      { id: "before", title: "Before", note: "n", reference: true, screens: [screen("b-1"), screen("b-2")], edges: [] },
    ],
  };
  assert.deepEqual(unsaidSetNotes(project(others)), []);
});

test("the arrows the preflight walks are a journey's: one rule with the canvas", () => {
  const edge = [{ from: "a", to: "b" }];
  assert.equal(journeyFlow({ edges: edge }), true);
  assert.equal(journeyFlow({ edges: [] }), false);
  assert.equal(journeyFlow({}), false);
  assert.equal(journeyFlow({ edges: edge, groupedOnly: true }), false);
  assert.equal(journeyFlow({ edges: edge, reference: true }), false);
});
