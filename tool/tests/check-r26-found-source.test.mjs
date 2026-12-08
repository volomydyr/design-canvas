/**
 * A look's "sources" entry may say where the product's own asset was found as its file or folder inside the project, beside an
 * http(s) address (directions.mjs `sourceProblems`, `projectPathFound`; `plansFromDirections` passes the project root).
 *
 *   node --test tool/tests/check-r26-found-source.test.mjs
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { projectPathFound, sourceProblems } from "../directions.mjs";

const made = [];
const scratch = () => {
  const dir = mkdtempSync(path.join(tmpdir(), "canvas-r26-found-"));
  made.push(dir);
  return dir;
};
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

const direction = (found, extra = {}) => ({
  id: "1-studio",
  look: {
    case: "product look",
    font: "Figtree",
    icons: "The app's own icon set",
    illustrations: "none: the screens show product photos only",
    sources: [
      { what: "Figtree", found: "https://fonts.google.com/specimen/Figtree" },
      { what: "The app's own icon set", found },
    ],
    ...extra,
  },
});

test("a file or folder inside the project counts as found for the product's own assets", () => {
  const root = scratch();
  mkdirSync(path.join(root, "assets", "icons"), { recursive: true });
  writeFileSync(path.join(root, "assets", "fonts.ts"), "export {};\n");
  assert.deepEqual(sourceProblems(direction("assets/icons"), { root }), [], "a folder");
  assert.deepEqual(sourceProblems(direction("assets/fonts.ts"), { root }), [], "a file");
  assert.deepEqual(sourceProblems(direction(path.join(root, "assets", "icons")), { root }), [], "an absolute path under the project");
  assert.deepEqual(sourceProblems(direction("https://github.com/example/app/tree/main/assets/icons"), { root }), [], "a web address still passes");
});

test("a path that is missing, outside the project or the project itself is refused, naming both forms", () => {
  const root = scratch();
  const outside = scratch();
  writeFileSync(path.join(outside, "icons.svg"), "<svg/>");
  symlinkSync(outside, path.join(root, "linked"));
  for (const found of ["assets/missing", "../" + path.basename(outside) + "/icons.svg", outside, "linked/icons.svg", ".", "fonts.google.com"]) {
    const problems = sourceProblems(direction(found), { root });
    assert.equal(problems.length, 1, `${found}: ${problems.join("\n")}`);
    assert.match(problems[0], /has "found" .*: give the http\(s\) address of the page where it was found, or, for the product's own asset, the path of its file or folder inside the project$/);
  }
  /* Without a project root nothing is a project path: the rule is the web address alone, as before. */
  writeFileSync(path.join(root, "icons.ts"), "export {};\n");
  assert.equal(sourceProblems(direction("icons.ts")).length, 1);
  assert.equal(projectPathFound("icons.ts", root), true);
  assert.equal(projectPathFound("icons.ts", null), false);
});
