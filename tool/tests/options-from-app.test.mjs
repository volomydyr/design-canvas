/**
 * Tests for an exploration whose options are photographed from another app (`app` on its frames, a name in settings `apps`):
 * the options are built and checked by the question map in the project that serves them, and this canvas shows them beside
 * its own screens.
 *
 *   node --test tool/tests/options-from-app.test.mjs
 *
 * What these tests prove:
 *   - A frame taken from a listed app at an option page address counts as built from a question map (the preflight's rule),
 *     and the check's built rule accepts it without a map in this project.
 *   - The same address with no `app`, or with an app the settings do not list, is refused as before.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

const APPS = { prototype: "http://localhost:3102" };
const option = (extra = {}) => ({ id: "board-1", route: "/media/design-canvas/explore/board/layout/1-grid?state=default", ...extra });

test("an option frame from a listed app counts as built from a question map", async () => {
  const { builtFromMap } = await import("../preflight-rules.mjs");
  assert.equal(builtFromMap(option({ app: "prototype" }), "workspace", APPS), true);
  assert.equal(builtFromMap(option(), "workspace", APPS), false, "no app: this project's own map must have built it");
  assert.equal(builtFromMap(option({ app: "elsewhere" }), "workspace", APPS), false, "an app the settings do not list");
  assert.equal(builtFromMap({ id: "x", route: "/board", app: "prototype" }, "workspace", APPS), false, "not an option page");
  assert.equal(builtFromMap({ id: "own", url: "/design-canvas/explore/workspace/q/1-a" }, "workspace", APPS), true, "this canvas's own map, as before");
});

test("the built rule accepts an option page from a listed app without a map here, and refuses it without one", async () => {
  const { builtProblems } = await import("../check-canvas.mjs");
  assert.deepEqual(builtProblems({ screens: [option({ app: "prototype" })], maps: new Map(), native: false, apps: APPS }), []);
  const refused = builtProblems({ screens: [option()], maps: new Map(), native: false, apps: APPS });
  assert.equal(refused.length, 1, refused.join("\n"));
});
