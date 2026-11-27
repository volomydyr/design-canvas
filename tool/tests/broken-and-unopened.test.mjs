/**
 * A frame with a broken image is never ready by silence, and a page the explorer could not open stays on the judgment list.
 *
 *   node --test tool/tests/broken-and-unopened.test.mjs
 *
 * What these tests prove:
 *   - With no `brokenImages`, a picture whose image never loaded fails, naming the image's address.
 *   - A `brokenImages` list covers only the images it names; `true` covers all; what a declaration covers is in the verdict.
 *   - The explorer's failed pages are kept across runs and dropped once a run opens them.
 */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { brokenImageProblems, declaredBrokenFrames, declaredBrokenWords } from "../check-canvas.mjs";
import { explorerPages, rememberUnopened } from "../unopened-pages.mjs";

const ICON = "https://icons.example.test/ip3/www.example.com.ico";
const shot = (extra = {}) => ({ screenId: "site", images: { shown: 1, empty: 1, broken: 1, sources: [ICON] }, ...extra });

test("an image that never loaded fails the frame unless a declaration names it", () => {
  const [line] = brokenImageProblems({ id: "site" }, shot());
  assert.match(line, /^site: 1 image\(s\) on screen never loaded \(https:\/\/icons\.example\.test\/ip3\/www\.example\.com\.ico\), so the picture has holes in it/);
  assert.match(line, /allowReads/);
  assert.deepEqual(brokenImageProblems({ id: "site", brokenImages: ["icons.example.test"] }, shot()), [], "a list naming the image covers it");
  assert.deepEqual(brokenImageProblems({ id: "site", brokenImages: true }, shot()), [], "true covers every image");
  assert.match(brokenImageProblems({ id: "site", brokenImages: ["cdn.other.test"] }, shot())[0], /never loaded that its brokenImages does not name: https:\/\/icons\.example\.test/);
  assert.match(brokenImageProblems({ id: "site", brokenImages: [] }, shot())[0], /so the picture has holes in it/, "an empty list declares nothing");
  assert.deepEqual(brokenImageProblems({ id: "site" }, shot({ images: { shown: 1, empty: 0, broken: 0 } })), [], "every image loaded");
});

test("frames shown broken as declared are said in the verdict, never only in a note", () => {
  const screens = [{ id: "site", brokenImages: true }, { id: "plain" }, { id: "fixed", brokenImages: true }];
  const shots = [shot(), { screenId: "plain", images: { shown: 2, empty: 0, broken: 0 } }, { screenId: "fixed", images: { shown: 1, empty: 0, broken: 0 } }];
  const frames = declaredBrokenFrames({ screens, shots });
  assert.deepEqual(frames, [{ id: "site", sources: [ICON] }]);
  assert.equal(declaredBrokenWords(frames), `; 1 frame(s) show images broken as declared (brokenImages): ${ICON}`);
  assert.equal(declaredBrokenWords([]), "");
});

const made = [];
after(() => made.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

test("a page the explorer could not open stays listed until a run opens it", () => {
  const output = [
    "ok   /teams                       1 state(s), 0 press(es)",
    "FAIL /sso                         0 state(s), 0 press(es): it never finished loading in 60s (it shows no words)",
  ].join("\n");
  assert.deepEqual(explorerPages(output), { opened: ["/teams"], failed: [{ route: "/sso", why: "it never finished loading in 60s (it shows no words)" }] });
  const canvasDir = mkdtempSync(path.join(tmpdir(), "unopened-"));
  made.push(canvasDir);
  assert.deepEqual(rememberUnopened(canvasDir, output, "t1").map((one) => one.route), ["/sso"]);
  /* A later run that explores only another canvas still names it. */
  assert.deepEqual(rememberUnopened(canvasDir, "ok   /websites   2 state(s), 1 press(es)", "t2"), [{ route: "/sso", why: "it never finished loading in 60s (it shows no words)", at: "t1" }]);
  /* A run that opens it takes it off. */
  assert.deepEqual(rememberUnopened(canvasDir, "ok   /sso   1 state(s), 0 press(es)", "t3"), []);
});
