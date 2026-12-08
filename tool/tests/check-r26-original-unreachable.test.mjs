/**
 * A phone canvas declared a redesign whose original build cannot be reached is not failed for frames that name no original: one
 * note, and each frame keeps Add Original (check-canvas.mjs `phoneOriginal`, `originalSwitchFor`). The builder's directions card
 * names both forms a look's "found" may take (explore-brief.mjs `cardText`).
 *
 *   node --test tool/tests/check-r26-original-unreachable.test.mjs
 */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { originalSwitchFor, phoneOriginal } from "../check-canvas.mjs";
import { cardText } from "../explore-brief.mjs";
import { unsaidOriginalProblems } from "../preflight-rules.mjs";

const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

const frames = [
  { id: "home", view: "flow", route: "/home" },
  { id: "detail", view: "flow", route: "/detail" },
];

test("an original build is reachable only when a phone app with a simulator block has its folder and, when it names a port, its Metro", async () => {
  const folder = mkdtempSync(path.join(tmpdir(), "canvas-r26-original-"));
  made.push(folder);
  const app = (extra = {}) => ({ phoneApps: { original: { worktree: folder, simulator: { bundleId: "com.example.original", metroPort: 8082 }, ...extra } } });
  assert.equal((await phoneOriginal({})).reachable, false);
  assert.match((await phoneOriginal({})).why, /"apps" names none/);
  assert.equal((await phoneOriginal({ phoneApps: { original: { worktree: folder } } })).reachable, false, "no simulator block");
  assert.equal((await phoneOriginal(app({ worktree: path.join(folder, "gone") }), { answers: async () => true })).reachable, false, "its folder is missing");
  assert.equal((await phoneOriginal(app(), { answers: async () => false })).reachable, false, "its Metro does not answer");
  assert.deepEqual(await phoneOriginal(app(), { answers: async () => true }), { reachable: true, why: null, name: "original" });
});

test("a phone redesign with no reachable original is one note, never an original-switch failure", async () => {
  const held = await originalSwitchFor({ redesign: true, native: true, settings: {}, answers: async () => false });
  assert.equal(held.redesign, false);
  assert.match(held.note, /^original switch: this redesign names no original yet: no original build of this phone app is reachable .*, so each frame keeps Add Original and none is asked for$/);
  assert.deepEqual(unsaidOriginalProblems({ redesign: held.redesign, explorations: [], screens: frames }), []);
});

test("with the original reachable, or on the web, a redesign is held to naming its originals as before", async () => {
  const folder = mkdtempSync(path.join(tmpdir(), "canvas-r26-original-"));
  made.push(folder);
  const settings = { phoneApps: { original: { worktree: folder, simulator: { bundleId: "com.example.original", metroPort: 8082 } } } };
  const reachable = await originalSwitchFor({ redesign: true, native: true, settings, answers: async () => true });
  assert.deepEqual(reachable, { redesign: true, note: null });
  assert.equal(unsaidOriginalProblems({ redesign: reachable.redesign, explorations: [], screens: frames }).length, 1);
  assert.deepEqual(await originalSwitchFor({ redesign: true, native: false, settings: {} }), { redesign: true, note: null }, "a web canvas");
  assert.deepEqual(await originalSwitchFor({ redesign: undefined, native: true, settings: {} }), { redesign: undefined, note: null }, "no redesign declared");
});

test("the directions card says a look's found is a web address, or a path inside the project for the product's own assets", () => {
  const text = cardText({ slug: "main", stack: { platform: "web", stack: { kind: "next" } }, floor: 1, tool: (name) => `node /skill/tool/${name}` });
  assert.match(text, /"found": "<URL of the page it was found on, or, for the product's own icons or fonts, the path of their file or folder inside the project>"/);
});
