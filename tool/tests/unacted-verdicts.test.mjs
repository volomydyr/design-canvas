/**
 * A round refuses while a like or dislike of the reviewer's waits for a next round (explore-map.mjs `unactedVerdictLines`,
 * called by explore-round.mjs before anything is built).
 *
 *   node --test tool/tests/unacted-verdicts.test.mjs
 *
 * What these tests prove:
 *   - With no verdict (a first round), nothing is refused.
 *   - A like and a dislike no `--next-round` has spent are named per question, with the liked option in the command to run.
 *   - Once a next round marked them spent (`consumedAt`), the round goes on.
 *   - A verdict on a frame of no question of this exploration does not count.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { unactedVerdictLines } from "../explore-map.mjs";

const TOOL = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const made = [];
after(() => made.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

const MAP = { canvas: "shop", title: "Shop", note: "Two pages", questions: [{ id: "music" }, { id: "cover" }] };

function project() {
  const root = mkdtempSync(path.join(tmpdir(), "unacted-verdicts-"));
  made.push(root);
  const canvasDir = path.join(root, "design-canvas");
  for (const name of ["1-quiet-clip.tsx", "2-loud-intro.tsx", "3-no-music.tsx"]) {
    mkdirSync(path.join(canvasDir, "project", "explore", "shop", "music"), { recursive: true });
    writeFileSync(path.join(canvasDir, "project", "explore", "shop", "music", name), "export const option = {};\n");
  }
  writeFileSync(path.join(canvasDir, "project", "explore", "shop", "map.json"), JSON.stringify(MAP));
  return canvasDir;
}

async function review(canvasDir, comments) {
  const { commentPaths, writeCommentFile } = await import(pathToFileURL(path.join(TOOL, "..", "core", "comment-file.mjs")).href);
  await writeCommentFile(commentPaths(canvasDir, "shop"), { comments });
}

test("a first round with no verdict is never refused", async () => {
  const canvasDir = project();
  assert.deepEqual(await unactedVerdictLines({ canvasDir, slug: "shop", map: MAP }), { lines: [] });
});

test("a like and a dislike no next round acted on are named, with the command that acts on them", async () => {
  const canvasDir = project();
  await review(canvasDir, [
    { id: "c1", screenId: "music-1-quiet-clip", kind: "like", note: "Liked.", createdAt: "2026-11-20T10:00:00Z" },
    { id: "c2", screenId: "music-2-loud-intro-playing", kind: "dislike", note: "Disliked.", createdAt: "2026-11-20T10:01:00Z" },
    { id: "c3", screenId: "elsewhere-home", kind: "like", note: "Liked.", createdAt: "2026-11-20T10:02:00Z" },
  ]);
  const { lines } = await unactedVerdictLines({ canvasDir, slug: "shop", map: MAP });
  assert.equal(lines.length, 1, lines.join("\n"));
  assert.match(lines[0], /^music: the reviewer's like on music-1-quiet-clip, dislike on music-2-loud-intro-playing have not been acted on by a next round/);
  assert.match(lines[0], /--next-round music --keep 1-quiet-clip --options <n> first, then this round$/);
});

test("verdicts a next round spent no longer stop the round", async () => {
  const canvasDir = project();
  await review(canvasDir, [
    { id: "c1", screenId: "music-1-quiet-clip", kind: "like", note: "Liked.", createdAt: "2026-11-20T10:00:00Z", consumedAt: "2026-11-20T10:05:00Z" },
    { id: "c2", screenId: "music-3-no-music", kind: "dislike", note: "Disliked.", createdAt: "2026-11-20T10:01:00Z", consumedAt: "2026-11-20T10:05:00Z" },
    { id: "c4", screenId: "music-1-quiet-clip", note: "Softer fade", createdAt: "2026-11-20T10:06:00Z" },
  ]);
  assert.deepEqual(await unactedVerdictLines({ canvasDir, slug: "shop", map: MAP }), { lines: [] }, "a note is not a verdict");
});

test("a dislike alone asks for a next round that keeps nothing", async () => {
  const canvasDir = project();
  await review(canvasDir, [{ id: "c1", screenId: "music-3-no-music", kind: "dislike", note: "Disliked.", createdAt: "2026-11-20T10:00:00Z" }]);
  const { lines } = await unactedVerdictLines({ canvasDir, slug: "shop", map: MAP });
  assert.match(lines[0], /^music: the reviewer's dislike on music-3-no-music has not been acted on/);
  assert.match(lines[0], /--keep none --options <n>/);
});
