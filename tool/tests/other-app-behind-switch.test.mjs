/**
 * Tests for where a screen taken from another app may be drawn (`drawnFromOtherApp`): behind a frame's switch, as a frame of a
 * reference flow, or as an exploration option photographed from the app that builds it. Anywhere else it is refused, naming
 * the switch.
 *
 *   node --test tool/tests/other-app-behind-switch.test.mjs
 */
import assert from "node:assert/strict";
import { test } from "node:test";

test("a screen of another app drawn as a frame of its own is refused, naming the reference flow and redesigns", async () => {
  const { drawnFromOtherApp } = await import("../project-settings.mjs");
  const problems = drawnFromOtherApp([
    { id: "list-before", route: "/tasks", app: "before", view: "exploration" },
    { id: "list-old", route: "/tasks", app: "before", view: "flow" },
  ]);
  assert.equal(problems.length, 2, problems.join("\n"));
  for (const line of problems) {
    assert.match(line, /reference flow/);
    assert.match(line, /redesigns/);
  }
  assert.match(problems[0], /^list-before:/);
});

test("a reference frame, an option photographed from the app that builds it, and a screen of this app pass", async () => {
  const { drawnFromOtherApp } = await import("../project-settings.mjs");
  assert.deepEqual(
    drawnFromOtherApp([
      { id: "list-original", route: "/tasks", app: "before", view: "reference" },
      { id: "board-1", route: "/base/design-canvas/explore/board/layout/1-grid?state=default", app: "prototype", view: "exploration" },
      { id: "list", route: "/tasks", view: "flow" },
      { id: "note", explain: "Outside this app", app: "before", view: "explain" },
    ]),
    [],
  );
});

test("the preflight, the capture and the check each refuse it", async () => {
  const { readFileSync } = await import("node:fs");
  const path = await import("node:path");
  const { fileURLToPath } = await import("node:url");
  const tool = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
  for (const file of ["preflight.mjs", "capture.mjs", "check-canvas.mjs"])
    assert.match(readFileSync(path.join(tool, file), "utf8"), /drawnFromOtherApp\(/, `${file} calls drawnFromOtherApp`);
});
