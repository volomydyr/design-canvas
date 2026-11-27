/**
 * One exploration frame taken off the canvas on the reviewer's word, with its notes: `explore-map.mjs --remove-frame`.
 *
 *   node --test tool/tests/remove-frame.test.mjs
 *
 * What these tests prove:
 *   - The flag records the removal and lists each note on the frame (id, frame, words) and each like, so the agent tells the
 *     reviewer what happened to each; a note on another frame is not listed.
 *   - Once the frame leaves the declaration, the comment check the preflight and the capture share (`planPins` with
 *     `removedQuestions`) lets the listed notes go; without the record, or for a note the run never listed, it still refuses.
 *   - A frame id that is not an exploration frame of the canvas is refused, a frame of the canvas's flows is refused as out of
 *     scope; a section's only option points to --remove when the section comes from a question map, and leaves with it otherwise.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { planPins } from "../comment-integrity.mjs";
import { removedQuestions } from "../explore-map.mjs";

const TOOL = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
const write = (root, file, text) => {
  mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  writeFileSync(path.join(root, file), text);
};

const frame = (id, label, extra = {}) => ({ id, label, route: `/studio/design-canvas/explore/studio/${id}`, ...extra });
/** A canvas written by hand: one flow, a three-frame section and a one-option section. `drop` leaves frames out. */
function canvasFile(drop = []) {
  const keep = (screens) => screens.filter((one) => !drop.includes(one.id));
  const declaration = {
    title: "Studio",
    viewport: { w: 1200, h: 800 },
    flows: [{ id: "ws", title: "Workspace", edges: [], screens: [frame("ws-rest", "Workspace")] }],
    explorations: [
      {
        id: "r1-generate",
        surface: "Photos and Generate",
        title: "What Happens Around Generate?",
        note: "n",
        round: 1,
        original: "ws-rest",
        screens: keep([frame("r1-adding", "Add Photos"), frame("r1-credits", "Not Enough Credits"), frame("r1-running", "After Generate", { under: "r1-credits" })]),
      },
      { id: "r1-solo", surface: "Solo", title: "Where Does It Sit?", note: "n", round: 1, original: "ws-rest", screens: keep([frame("r1-solo-rest", "At Rest")]) },
    ],
  };
  return `export const StudioCanvas = ${JSON.stringify(declaration, null, 2)};\n`;
}

async function project() {
  const root = mkdtempSync(path.join(tmpdir(), "remove-frame-"));
  made.push(root);
  write(root, "package.json", JSON.stringify({ name: "studio", private: true }));
  write(root, "design-canvas/project/canvases/studio.ts", canvasFile());
  write(root, "design-canvas/project/flows.ts", 'import { StudioCanvas } from "./canvases/studio";\n\nexport const CANVASES = {\n  studio: StudioCanvas,\n};\n');
  const canvasDir = path.join(root, "design-canvas");
  const { commentPaths, writeCommentFile } = await import(pathToFileURL(path.join(TOOL, "..", "core", "comment-file.mjs")).href);
  const paths = commentPaths(canvasDir, "studio");
  await writeCommentFile(paths, {
    comments: [
      { id: "c31", screenId: "r1-adding", note: "This step was taken out of the window, remove it", createdAt: "2026-11-11T10:00:00Z" },
      { id: "c32", screenId: "r1-adding", kind: "like", note: "Liked." },
      { id: "c33", screenId: "r1-credits", note: "Shorter title", createdAt: "2026-11-11T10:05:00Z" },
    ],
  });
  return { root, canvasDir, paths, writeCommentFile };
}

const run = (root, ...args) => spawnSync(process.execPath, [path.join(TOOL, "explore-map.mjs"), "--canvas", "studio", ...args, "--project", root], { encoding: "utf8" });
const preflight = (root) => {
  const out = spawnSync(process.execPath, [path.join(TOOL, "preflight.mjs"), "--canvas", "studio", "--no-claims", "--project", root], { encoding: "utf8" });
  return out.stdout + out.stderr;
};

test("--remove-frame records the removal, lists the frame's notes and likes, and the frame then leaves with them", async () => {
  const { root, canvasDir, paths } = await project();
  const removed = run(root, "--remove-frame", "r1-adding");
  assert.equal(removed.status, 0, removed.stdout + removed.stderr);
  assert.match(removed.stdout, /c31 on r1-adding: "This step was taken out of the window, remove it"/);
  assert.match(removed.stdout, /c32: a like on r1-adding/);
  assert.doesNotMatch(removed.stdout, /c33/, "a note on another frame stays");

  /* The record alone changes nothing while the frame is declared; once it is dropped, the shared comment check lets c31 go. */
  write(root, "design-canvas/project/canvases/studio.ts", canvasFile(["r1-adding"]));
  const released = preflight(root);
  assert.doesNotMatch(released, /no longer declared/, released);
  assert.match(released, /comments \.+ ok/, released);
  /* c31 was carried by a Hand Off (a record without `handedOffAt` counts as sent), so it stays in the file for the reviewer and
     is closed with drain.mjs --removed; a note no Hand Off carried would leave with the frame. */
  assert.match(released, /kept c31 on r1-adding: a Hand Off sent it to the agent/, released);
  assert.match(released, /drain\.mjs --ids c31 --removed/, released);
  const { readCommentFile } = await import(pathToFileURL(path.join(TOOL, "..", "core", "comment-file.mjs")).href);
  const declared = new Map([["ws-rest", {}], ["r1-credits", {}], ["r1-running", {}], ["r1-solo-rest", {}]]);
  const comments = (await readCommentFile(paths)).comments;
  const plan = planPins({ comments, declared, successors: {}, removed: removedQuestions(canvasDir, "studio") });
  assert.deepEqual(plan.held.map((one) => one.id), ["c31"], "the capture keeps the listed note a Hand Off sent");
  assert.deepEqual(plan.released, []);
  assert.deepEqual(plan.refused, []);
  /* The same listed note, never sent, leaves with its frame. */
  const unsent = comments.map((one) => (one.id === "c31" ? { ...one, handedOffAt: null } : one));
  const plain = planPins({ comments: unsent, declared, successors: {}, removed: removedQuestions(canvasDir, "studio") });
  assert.deepEqual(plain.released.map((one) => one.id), ["c31"], "the capture releases the listed note no Hand Off carried");
  assert.deepEqual(plain.refused, []);
});

test("a frame dropped without the record, or a note the run never listed, still refuses as today", async () => {
  const { root, canvasDir, paths, writeCommentFile } = await project();
  write(root, "design-canvas/project/canvases/studio.ts", canvasFile(["r1-adding"]));
  assert.match(preflight(root), /frame "r1-adding" is no longer declared and still carries 1 comment\(s\) \(unread: c31\)/);

  /* Recorded while declared, then a later note arrives on the frame: that note was never listed, so it holds the frame. */
  write(root, "design-canvas/project/canvases/studio.ts", canvasFile());
  assert.equal(run(root, "--remove-frame", "r1-adding").status, 0);
  const { readCommentFile } = await import(pathToFileURL(path.join(TOOL, "..", "core", "comment-file.mjs")).href);
  const file = await readCommentFile(paths);
  await writeCommentFile(paths, { ...file, comments: [...file.comments, { id: "c34", screenId: "r1-adding", note: "Also this", createdAt: "2026-11-11T11:00:00Z" }] });
  write(root, "design-canvas/project/canvases/studio.ts", canvasFile(["r1-adding"]));
  assert.match(preflight(root), /frame "r1-adding" is no longer declared and still carries 1 comment\(s\) \(unread: c34\)/);
  assert.equal(removedQuestions(canvasDir, "studio")("r1-adding", "c34"), false);
  assert.equal(removedQuestions(canvasDir, "studio")("r1-credits", "c33"), false, "only the named frame");
});

test("--remove-frame refuses an unknown id and a flow frame, and takes a hand-written section's only option", async () => {
  const { root, canvasDir } = await project();
  const unknown = run(root, "--remove-frame", "r1-nowhere");
  assert.equal(unknown.status, 1);
  assert.match(unknown.stderr, /r1-nowhere is not a frame of an exploration of the studio canvas/);
  const flow = run(root, "--remove-frame", "ws-rest");
  assert.equal(flow.status, 1);
  assert.match(flow.stderr, /ws-rest is a frame of the studio canvas's Grouped Screens or User Flows, which --remove-frame does not take/);
  /* A refusal records nothing. */
  assert.equal(removedQuestions(canvasDir, "studio"), null);
  assert.ok(!existsSync(path.join(canvasDir, "rounds", "removed-frames-studio.json")));
  /* A section written by hand has no question for --remove: its only option leaves the same way, and the section with it. */
  const only = run(root, "--remove-frame", "r1-solo-rest");
  assert.equal(only.status, 0, only.stderr);
  assert.ok(existsSync(path.join(canvasDir, "rounds", "removed-frames-studio.json")));
});
