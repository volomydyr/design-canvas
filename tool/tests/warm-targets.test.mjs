/**
 * Tests for the pages an exploration round opens before its pictures (`warmTargets`): a Today frame taken from another app
 * is opened on that app, never on the project's own.
 *
 *   node --test tool/tests/warm-targets.test.mjs
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const TOOL = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

test("a Today frame from another app is opened on that app, the options on the project's own", async () => {
  const { warmTargets } = await import("../warm-targets.mjs");
  const screens = [
    { id: "board-1", route: "/design-canvas/explore/board/q/1-a?state=default" },
    { id: "board-1-empty", route: "/design-canvas/explore/board/q/1-a?state=empty" },
    { id: "board-today", route: "/board?tab=all", app: "original" },
    { id: "list-today", route: "/list" },
  ];
  assert.deepEqual(warmTargets(screens, "http://localhost:3102/", { original: "http://localhost:3101/" }), [
    { base: "http://localhost:3102", route: "/design-canvas/explore/board/q/1-a", app: null },
    { base: "http://localhost:3101", route: "/board", app: "original" },
    { base: "http://localhost:3102", route: "/list", app: null },
  ]);
});

test("an app the settings do not name has no address, so it is reported, never opened on the project's app", async () => {
  const { warmTargets } = await import("../warm-targets.mjs");
  assert.deepEqual(warmTargets([{ id: "t", route: "/board", app: "gone" }], "http://localhost:3102", {}), [{ base: null, route: "/board", app: "gone" }]);
});

test("the exploration round warms through warmTargets, with the settings' apps", () => {
  const source = readFileSync(path.join(TOOL, "explore-round.mjs"), "utf8");
  assert.match(source, /warmTargets\(/);
  assert.match(source, /settings\.apps/);
});
