/**
 * The capture with an image the app really shows broken (capture.mjs): the fixture app's /broken page, whose second image the
 * run's store of answers records as answered empty, as an icon service answers for a site it has no icon for.
 *
 *   CANVAS_TEST_PROJECT=/path/to/project node --test tool/tests/r28-capture-app-broken.test.mjs
 *
 * What these tests prove:
 *   - An image whose host answered empty is photographed as the app shows it: the run passes, with one note for its host and no
 *     "broken image" listing, though the frame declares no `brokenImages`.
 *   - The same image recorded as cut by the read guard is listed and fails the run, as before.
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";

import { startFixture } from "./fixture-app.mjs";
import { toolArgs } from "./skill-tools.mjs";

const PROJECT = process.env.CANVAS_TEST_PROJECT;
const needsProject = (name, run) =>
  PROJECT ? test(name, { timeout: 400_000 }, run) : test(name, { skip: "set CANVAS_TEST_PROJECT to a project that has playwright and esbuild to run this test" }, run);

const made = [];
after(() => made.forEach((dir) => rmSync(dir, { recursive: true, force: true })));
let fixture;
before(async () => {
  if (PROJECT) fixture = await startFixture({ host: "127.0.0.1" });
});
after(() => fixture?.close());
const base = () => `http://127.0.0.1:${fixture.port}`;

function makeProject() {
  const dir = mkdtempSync(path.join(tmpdir(), "r28-capture-"));
  made.push(dir);
  symlinkSync(path.join(PROJECT, "node_modules"), path.join(dir, "node_modules"));
  mkdirSync(path.join(dir, "design-canvas", "project"), { recursive: true });
  const canvas = {
    title: "Gallery",
    note: "The fixture canvas.",
    viewport: { w: 1440, h: 900 },
    frameScale: 0.8,
    flows: [{ id: "gallery", title: "Gallery", note: "Frames of the fixture app.", edges: [], screens: [{ id: "gallery", label: "Gallery", note: "A frame of the fixture app", route: "/broken", kind: "Fixture", expect: ["Two photographs, one of them gone"], oneViewport: true }] }],
  };
  writeFileSync(path.join(dir, "design-canvas", "project", "flows.ts"), `export const CANVASES = ${JSON.stringify({ gallery: canvas }, null, 2)};\n`);
  const dumped = spawnSync(process.execPath, toolArgs("dump-screens.mjs", dir, ["--canvas", "gallery"]), { cwd: dir, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  assert.equal(dumped.status, 0, dumped.stderr);
  const file = path.join(dir, "gallery.screens.json");
  writeFileSync(file, dumped.stdout);
  return { dir, file };
}

/** Answers kept in a run's store as outside-reads.mjs writes them. */
function seedStore(dir, run, answers) {
  mkdirSync(path.join(dir, run), { recursive: true });
  for (const [url, answer] of Object.entries(answers)) {
    const key = `GET ${url}`;
    writeFileSync(path.join(dir, run, `${createHash("sha256").update(key).digest("hex").slice(0, 32)}.json`), JSON.stringify({ key, at: new Date().toISOString(), answer }));
  }
}

const capture = (project, env) =>
  new Promise((resolve) => {
    let out = "";
    const args = ["--canvas", "gallery", "--url", base(), "--no-login-check", "--delta-out", path.join(project.dir, "delta"), "--screens-file", project.file, "--no-warm", "--all"];
    const child = spawn(process.execPath, toolArgs("capture.mjs", project.dir, args), { cwd: project.dir, env: { ...process.env, ...env } });
    child.stdout.on("data", (chunk) => (out += chunk));
    child.stderr.on("data", (chunk) => (out += chunk));
    child.on("close", (code) => resolve({ code, out }));
  });

needsProject("an image its host answered empty is photographed as the app shows it; one the guard cut still fails", async () => {
  const gone = `${base()}/media/gone.png`;
  const store = mkdtempSync(path.join(tmpdir(), "r28-capture-store-"));
  made.push(store);
  seedStore(store, "empty-run", { [gone]: { status: 200, headers: { "content-type": "text/plain;charset=US-ASCII" }, body: "" } });
  seedStore(store, "cut-run", { [gone]: { failed: "timedout" } });

  const shown = await capture(makeProject(), { CANVAS_OUTSIDE_DIR: store, CANVAS_OUTSIDE_RUN: "empty-run" });
  assert.equal(shown.code, 0, shown.out);
  const notes = shown.out.split("\n").filter((line) => line.startsWith("note: the app shows"));
  assert.equal(notes.length, 1, shown.out);
  assert.match(notes[0], /^note: the app shows 1 image\(s\) from 127\.0\.0\.1:\d+ broken \(http:\/\/127\.0\.0\.1:\d+\/media\/gone\.png\): its host answered with an empty answer \(200, text\/plain\), so 1 frame\(s\) are photographed as the app shows them, and nothing fails for it \(gallery\)$/);
  assert.doesNotMatch(shown.out, /frame\(s\) with a broken image/);
  assert.match(shown.out, /every capture proved its claims/);

  const cut = await capture(makeProject(), { CANVAS_OUTSIDE_DIR: store, CANVAS_OUTSIDE_RUN: "cut-run" });
  assert.equal(cut.code, 1, cut.out);
  assert.match(cut.out, /  ! gallery: photographed with 1 of 2 images broken/);
  assert.doesNotMatch(cut.out, /note: the app shows/);
});
