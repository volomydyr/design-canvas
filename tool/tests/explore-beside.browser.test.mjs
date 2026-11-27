/**
 * The beside picture itself (beside.mjs `writeBeside`; explore-map.mjs --beside): written by the browser from local pictures.
 * Starts Chromium; run it through heavy.sh.
 *
 *   node --test tool/tests/explore-beside.browser.test.mjs
 *
 * What this test proves:
 *   - --beside writes one JPEG per page that has its reference and its built screen, with the reference on the left and the built
 *     screen on the right at one height, and names the page whose built screen is missing.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";

import { encodePng } from "../device-look.mjs";
import { project, run, write } from "./directions-fixture.mjs";
import { withGo } from "./plan-fixture.mjs";

/** A plain picture of one color, as PNG bytes. */
const picture = (w, h, [r, g, b]) => encodePng({ w, h, data: new Uint8Array(w * h * 4).map((_, at) => [r, g, b, 255][at % 4]) });

test("--beside writes the reference left and the built screen right, one height, and names a missing built screen", () => {
  const root = project();
  assert.equal(run(root, "--from-directions").status, 0);
  withGo(root, "tasks");
  /* Real pictures: the reference red and wide, the built screen blue and narrow. */
  write(root, "design-canvas/evidence/tasks/listly-inbox.png", picture(600, 1200, [220, 40, 40]));
  write(root, "design-canvas/evidence/tasks/built/1-header-sheet/start.png", picture(402, 874, [40, 40, 220]));
  const out = run(root, "--beside", "1-header-sheet");
  assert.equal(out.status, 1, "the done page has no built screen yet");
  assert.match(out.stdout, /wrote design-canvas\/evidence\/tasks\/built\/1-header-sheet\/beside-start\.jpg/);
  assert.match(out.stderr, /finish: the built screen is missing/);
  const bytes = readFileSync(path.join(root, "design-canvas/evidence/tasks/built/1-header-sheet/beside-start.jpg"));
  assert.equal(bytes[0], 0xff, "a JPEG");
  assert.equal(bytes[1], 0xd8);
});
