/**
 * Tests for the share page's look in a browser before it is published (`share-proof.mjs`, called by `review-build.mjs`), and
 * the canvas server's address that serves a built share page (`/design-canvas/<slug>/share/`, tool/server/app.mjs).
 *
 *   node --test tool/tests/share-proof.test.mjs
 *
 * The first tests need nothing. The server's address needs the skill's esbuild; the build itself runs the real review-build.mjs
 * against a copy of the sample canvas, starts that copy's canvas server and a headless browser, and stops both.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, describe, test } from "node:test";
import { pathToFileURL } from "node:url";

import { canvasTabOf, expectedShare, shareProblems } from "../share-proof.mjs";
import { NO_SKILL_DEPS, SKILL, stopCanvasServer, toolArgs } from "./skill-tools.mjs";

const FIXTURE = path.join(SKILL, "tool", "tests", "fixtures", "design-sample", "design-canvas");
const made = [];
const servers = [];
after(() => {
  for (const root of servers) stopCanvasServer(root);
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

/** A project holding a copy of the sample canvas, its manifest naming each picture by file name as the capture writes it. */
function sampleProject() {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "canvas-share-proof-")));
  made.push(root);
  cpSync(FIXTURE, path.join(root, "design-canvas"), { recursive: true });
  const manifest = path.join(root, "design-canvas", "shots", "sample", "manifest.json");
  const parsed = JSON.parse(readFileSync(manifest, "utf8"));
  for (const shot of parsed.shots) shot.file = path.basename(shot.file);
  writeFileSync(manifest, JSON.stringify(parsed, null, 2));
  spawnSync("git", ["init", "-q"], { cwd: root });
  return root;
}

/* ------------------------------------------------------------------ what the page must draw, and what differs */

/* A page shows one view of one canvas: its data's `views` holds that one view, or nothing on a page of explorations. */
const FLOWS = {
  sections: [],
  today: {},
  url: null,
  views: [
    {
      id: "flows",
      title: "User Flows",
      captions: false,
      groups: [
        { id: "flows-sign-in", nodes: [{ id: "welcome", pic: "welcome" }, { id: "check-email", explain: true }, { id: "home", pic: "home" }], edges: [{ d: "M0 0" }, { d: "M1 1" }] },
        { id: "flows-items", nodes: [{ id: "list", pic: "list" }], edges: [] },
      ],
    },
  ],
};
const KINDS = {
  sections: [],
  today: {},
  url: null,
  views: [{ id: "kinds", title: "Grouped Screens", captions: true, groups: [{ id: "kinds-Pages", nodes: [{ id: "kinds-home", pic: "home" }, { id: "kinds-list", pic: "list" }], edges: [] }] }],
};
const reading = (frames, extra = {}) => ({ width: 2000, height: 1200, panels: 1, frames, broken: [], edges: 0, explains: 0, ...extra });

test("a page of User Flows must draw every section, picture, card and arrow of its data", () => {
  assert.deepEqual(expectedShare(FLOWS), { title: "User Flows", panels: 2, frames: ["welcome", "home", "list"], explains: 1, edges: 2 });
});

test("a page of Grouped Screens must draw every group and picture of its data", () => {
  assert.deepEqual(expectedShare(KINDS), { title: "Grouped Screens", panels: 1, frames: ["kinds-home", "kinds-list"], explains: 0, edges: 0 });
});

test("a page of explorations draws its sections, each frame a picture", () => {
  const data = { views: [], today: {}, url: null, sections: [{ id: "list", frames: [{ id: "list-cards" }, { id: "list-compact" }] }, { id: "nav", frames: [{ id: "nav-a" }] }] };
  assert.deepEqual(expectedShare(data), { title: "Explorations", panels: 2, frames: ["list-cards", "list-compact", "nav-a"], explains: 0, edges: 0 });
});

test("a page that draws what its data says passes", () => {
  assert.deepEqual(shareProblems(expectedShare(FLOWS), reading(["welcome", "home", "list"], { panels: 2, edges: 2, explains: 1 })), []);
  assert.deepEqual(shareProblems(expectedShare(KINDS), reading(["kinds-home", "kinds-list"])), []);
});

test("a missing section, frame, card or arrow, an extra frame, a broken picture, an empty surface and a script error are each named", () => {
  const kinds = shareProblems(expectedShare(KINDS), reading(["kinds-home", "kinds-stray"], { broken: ["kinds-home"] }), ["DATA.views is undefined"]);
  assert.deepEqual(kinds, [
    "the share page threw a script error: DATA.views is undefined",
    "the share page does not draw 1 frame(s) of its data: kinds-list",
    "the share page draws 1 frame(s) its data does not have: kinds-stray",
    "the share page has 1 picture(s) that do not load or decode: kinds-home",
  ]);
  const flows = shareProblems(expectedShare(FLOWS), reading(["welcome", "home", "list"], { panels: 1, edges: 0, explains: 0, width: 0 }));
  assert.deepEqual(flows, [
    "the share page draws nothing: its surface is 0 by 1200 pixels",
    "the share page draws 1 section(s), and its data has 2",
    "the share page draws 0 arrow(s), and its data has 2",
    "the share page draws 0 explanation card(s), and its data has 1",
  ]);
});

test("the canvas beside a page is opened on the tab that page shows", () => {
  assert.equal(canvasTabOf(FLOWS), "flows");
  assert.equal(canvasTabOf(KINDS), "kinds");
  assert.equal(canvasTabOf({ sections: [{ id: "list", frames: [] }], views: [], today: {} }), "explore");
});

test("a page with no frame at all is never ready", () => {
  const empty = expectedShare({ sections: [], views: [], today: {} });
  assert.ok(shareProblems(empty, reading([], { panels: 0 })).includes("the share page has no frame to draw"));
});

/* ------------------------------------------------------------------ the canvas server serves the built page */

describe("the canvas server serves a built share page, and nothing else from its folder", { skip: NO_SKILL_DEPS }, () => {
  let app;
  const get = async (address) => app.answer(new Request(`http://localhost${address}`, { headers: { host: "localhost" } }));

  test("the page, its comments file and its pictures by plain name; a redirect to the slash; everything else refused", async () => {
    const root = sampleProject();
    const share = path.join(root, "design-canvas", "review", "sample");
    cpSync(path.join(root, "design-canvas", "shots", "sample"), path.join(share, "shots"), { recursive: true });
    writeFileSync(path.join(share, "index.html"), "<!doctype html><title>Sample Review</title>");
    writeFileSync(path.join(share, "review.json"), '{ "comments": [] }\n');
    writeFileSync(path.join(share, "publish.json"), "{}\n");
    const { canvasApp } = await import(pathToFileURL(path.join(SKILL, "tool", "server", "app.mjs")).href);
    app = await canvasApp({ projectRoot: root, onDeclaration: () => {} });
    try {
      assert.equal((await get("/design-canvas/sample/share")).headers.get("location"), "/design-canvas/sample/share/");
      const page = await get("/design-canvas/sample/share/");
      assert.equal(page.status, 200);
      assert.match(page.headers.get("content-type"), /^text\/html/);
      assert.match(await page.text(), /Sample Review/);
      assert.equal((await get("/design-canvas/sample/share/review.json")).status, 200);
      const picture = await get("/design-canvas/sample/share/shots/home.webp");
      assert.equal(picture.status, 200);
      assert.equal(picture.headers.get("content-type"), "image/webp");
      for (const address of ["/design-canvas/sample/share/publish.json", "/design-canvas/sample/share/shots/manifest.json", "/design-canvas/sample/share/shots/..%2F..%2F..%2Fsettings.webp", "/design-canvas/sample/share/snapshots/a.json", "/design-canvas/other/share/"])
        assert.equal((await get(address)).status, 404, address);
      /* The canvas page of the same slug is unchanged. */
      assert.equal((await get("/design-canvas/sample")).status, 200);
    } finally {
      app.stop();
    }
  });
});

/* ------------------------------------------------------------------ the build: seen beside its canvas, or not ready */

describe("review-build opens the share page beside its canvas before it is ready to publish", { skip: NO_SKILL_DEPS }, () => {
  const build = (root, args = []) => spawnSync(process.execPath, toolArgs("review-build.mjs", root, ["--canvas", "sample", "--as-is", ...args]), { cwd: root, encoding: "utf8", timeout: 180_000 });

  test("a page that draws its data: two screenshots, the served address, and a publish call, all under the page's own name", { timeout: 240_000 }, async () => {
    const root = sampleProject();
    servers.push(root);
    const run = build(root, ["--view", "flows"]);
    const out = `${run.stdout}${run.stderr}`;
    assert.equal(run.status, 0, out);
    const review = path.join(root, "design-canvas", "review", "sample--flows");
    const proof = path.join(review, "proof");
    assert.ok(out.includes(`the share page, screenshotted: ${path.join(proof, "share.png")}`), out);
    assert.ok(out.includes(`its canvas, screenshotted: ${path.join(proof, "canvas.png")}`), out);
    assert.ok(existsSync(path.join(proof, "share.png")) && existsSync(path.join(proof, "canvas.png")));
    const served = out.match(/the share page, served: (http:\/\/localhost:\d+\/design-canvas\/sample--flows\/share\/)/)?.[1];
    assert.ok(served, out);
    const page = await fetch(served);
    assert.equal(page.status, 200);
    assert.match(await page.text(), /<script id="canvas-data" type="application\/json">\{/);
    assert.match(out, /READY to publish/);
    assert.ok(existsSync(path.join(review, "publish.json")));
    /* The explorations page of the same canvas is a different page, and this build left nothing under its name. */
    assert.ok(!existsSync(path.join(root, "design-canvas", "review", "sample", "publish.json")));
  });

  test("a picture that does not decode leaves no publish call, not even an earlier one, and exits 1 naming the frame", { timeout: 240_000 }, () => {
    const root = sampleProject();
    servers.push(root);
    const review = path.join(root, "design-canvas", "review", "sample");
    assert.equal(build(root).status, 0);
    assert.ok(existsSync(path.join(review, "publish.json")));
    writeFileSync(path.join(root, "design-canvas", "shots", "sample", "list-cards.webp"), "not a picture");
    const run = build(root);
    const out = `${run.stdout}${run.stderr}`;
    assert.equal(run.status, 1, out);
    assert.match(out, /the share page has 1 picture\(s\) that do not load or decode: list-cards/);
    assert.match(out, /NOT READY: the share page did not pass its look in a browser/);
    assert.doesNotMatch(out, /READY to publish/);
    assert.ok(!existsSync(path.join(review, "publish.json")), "a publish call was left for a page that failed its look");
    /* The screenshots are still taken, so the reason can be seen. */
    assert.ok(existsSync(path.join(review, "proof", "share.png")));
  });
});
