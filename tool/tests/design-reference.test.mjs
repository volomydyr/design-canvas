/**
 * The design reference regenerates byte for byte: tool/design-ref/relock.mjs renders the canvas the skill ships (tool/app/dist/)
 * over the sample fixture in the 15 reference states, and every picture, styles.json and values.json it writes (and the
 * same in approved/) must equal what tool/tests/design-reference/ holds. So the locked reference is the
 * canvas exactly as it draws now, and a change to the canvas's look shows here and in tool/tests/design-ui.test.mjs until it is
 * approved and locked again.
 *
 * It needs a browser and a port, so it runs only when asked (tool/tests/browser-port.mjs):
 *   DESIGN_REF_PORT=<a free slot's port> node --test tool/tests/design-reference.test.mjs
 */
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { browserSkip, withPort } from "./browser-port.mjs";

const SKILL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const HARNESS = path.join(SKILL, "tool", "design-ref");
const REFERENCE = path.join(SKILL, "tool", "tests", "design-reference");

const filesIn = (dir) => readdirSync(dir).filter((name) => name !== "README.md" && statSync(path.join(dir, name)).isFile()).sort();

function sameFiles(out, expected) {
  assert.deepEqual(filesIn(out), filesIn(expected));
  for (const name of filesIn(expected))
    assert.ok(readFileSync(path.join(out, name)).equals(readFileSync(path.join(expected, name))), `${path.relative(REFERENCE, path.join(expected, name))} differs from the locked reference`);
}

test("the design reference regenerates identically", { skip: browserSkip, timeout: 900_000 }, async () => {
  const { relock } = await import(pathToFileURL(path.join(HARNESS, "relock.mjs")).href);
  await withPort(async (port) => {
    const out = mkdtempSync(path.join(tmpdir(), "design-ref-"));
    const work = mkdtempSync(path.join(tmpdir(), "design-ref-work-"));
    try {
      await relock({ port, out, work });
      sameFiles(out, REFERENCE);
      sameFiles(path.join(out, "approved"), path.join(REFERENCE, "approved"));
      /* The approved parts are held by the design test (design-ui.test.mjs), element by element and pixel by pixel inside each
         part's boxes; a part state's whole picture also holds a search caret or a hover, so it is not compared byte for byte. */
    } finally {
      rmSync(out, { recursive: true, force: true });
      rmSync(work, { recursive: true, force: true });
    }
  });
});
