/**
 * The preflight's side of a pages exploration's originals (`lintStructure`): each frame names its own (`redesigns`) or none,
 * so the exploration needs no `original`; an exploration of options still does.
 *
 *   node --test tool/tests/pages-original.test.mjs
 */
import assert from "node:assert/strict";
import { test } from "node:test";

const decl = (pages) => ({
  screens: [
    { id: "list-before", route: "/tasks", view: "reference" },
    { id: "list", route: "/tasks", view: "exploration", redesigns: "list-before" },
    { id: "detail", route: "/tasks/7", view: "exploration", redesigns: null },
  ],
  explorations: [
    {
      id: "restyle",
      ...(pages ? { pages: true } : {}),
      screens: [
        { id: "list", route: "/tasks", redesigns: "list-before" },
        { id: "detail", route: "/tasks/7", redesigns: null },
      ],
    },
  ],
});

test("a pages exploration with per-frame redesigns needs no original; one of options still does", async () => {
  const { lintStructure } = await import("../preflight-rules.mjs");
  const noOriginal = (problems) => problems.filter((one) => /no `original`/.test(one));
  assert.deepEqual(noOriginal(lintStructure(decl(true))), []);
  assert.equal(noOriginal(lintStructure(decl(false))).length, 1);
});

test("the declaration the preflight and the check read keeps a pages exploration's flag", async () => {
  const { readFileSync } = await import("node:fs");
  const path = await import("node:path");
  const { fileURLToPath } = await import("node:url");
  const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
  for (const file of ["tool/dump-screens.mjs", "core/shots-route.ts"])
    assert.match(readFileSync(path.join(root, file), "utf8"), /one\.pages \? \{ pages: true \}/, `${file} passes pages on`);
});
