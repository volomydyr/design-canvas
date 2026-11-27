/**
 * Reinstalling the canvas leaves a signed review file as the canvas wrote it.
 *
 *   node --test tool/tests/comments-install-sign.test.mjs
 *
 * A project the canvas runs from the skill keeps only what its app compiles in design-canvas/core/ (types.ts, system.ts), never
 * core/comment-file.mjs. The layout migration every install runs (scripts/migrate-layout.mjs) read that missing file as "an
 * install from before first visits", added `viewedAt` to a review the reviewer had not opened yet, and wrote it with no
 * signature. The next read found the file no longer matching its signature and put the last signed version back, saying the
 * file was changed outside the canvas, though nothing outside the canvas had touched it.
 *
 * Needs git (the comments history). No browser and no server.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { pathToFileURL } from "node:url";

import { SKILL } from "./skill-tools.mjs";

const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
const machine = realpathSync(mkdtempSync(path.join(tmpdir(), "comments-install-sign-machine-")));
made.push(machine);
/* The signing key lives beside the answers file: one key for this test. */
process.env.CANVAS_ANSWERS_FILE = path.join(machine, "answers.json");
const core = await import(pathToFileURL(path.join(SKILL, "core", "comment-file.mjs")).href);
const { migrateLayout } = await import(pathToFileURL(path.join(SKILL, "scripts", "migrate-layout.mjs")).href);

const note = (id, words) => ({ id, screenId: "home--phone", note: words, createdAt: "2026-11-14T16:52:00.000Z" });

/** A plain app's canvas folder as the installer leaves it, with a review the reviewer wrote before opening the canvas page. */
async function plainCanvas() {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "comments-install-sign-")));
  made.push(root);
  const canvasDir = path.join(root, "design-canvas");
  mkdirSync(path.join(canvasDir, "core"), { recursive: true });
  writeFileSync(path.join(canvasDir, "core", "types.ts"), "export type CanvasScreen = { id: string };\n");
  writeFileSync(path.join(canvasDir, "core", "system.ts"), "export const SYSTEM = {};\n");
  const paths = core.commentPaths(canvasDir, "home");
  await core.writeCommentFile(paths, { comments: [note("c1", "The tiles read as one block"), note("c2", "Name the total")], waiting: { "home--phone": "new" } }, "comments");
  return { canvasDir, paths, written: readFileSync(paths.json, "utf8") };
}

test("an install's layout migration leaves a signed review file as the canvas wrote it, so the next read puts nothing back", async () => {
  const { canvasDir, paths, written } = await plainCanvas();
  const said = migrateLayout(canvasDir);
  assert.equal(readFileSync(paths.json, "utf8"), written, `the review file is untouched (the migration said: ${JSON.stringify(said)})`);
  const read = await core.readCommentFile(paths);
  assert.equal(read.restored, undefined, `nothing was put back: ${read.restored}`);
  assert.equal(read.integrity, "ok");
  assert.equal(read.viewedAt, undefined, "a canvas page nobody opened yet is still unvisited, so its first visit still empties the queue");
  assert.deepEqual(read.waiting, { "home--phone": "new" });
});
