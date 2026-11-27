/**
 * A note that asks to remove its own frame is worked by the removal path, never by moving the note to another frame.
 *
 *   node --test tool/tests/removal-notes.test.mjs
 *
 * What these tests prove:
 *   - A note marked worked by removing its frame (`removedAt`, from `drain.mjs --removed`) stays in the review file on a frame
 *     that is gone: the comment check the preflight, the capture and the oracle share (`planPins`) neither refuses it nor lets it
 *     go, closing the note with its screen. Without the mark, the frame still holds the capture.
 *   - The hint for a frame leaving with a note names both ways out and when each applies: removed on the reviewer's word
 *     (`--removed`, after `--remove-frame` for an exploration frame), or renamed (`successors`).
 *   - A move by `successors` records the address the note was written on (`movedFromRoute`), which `drain.mjs --shown-on` reads.
 *   - `--remove-frame` on an exploration whose options are photographed on another project's canvas works in that project, where
 *     the frames are declared and the notes written, and is refused with that project's command in the project holding the map.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { applyMoves, planPins, remedyLine } from "../comment-integrity.mjs";
import { removedQuestions } from "../explore-map.mjs";

const TOOL = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const made = [];
const scratch = () => {
  const dir = mkdtempSync(path.join(tmpdir(), "canvas-removal-notes-"));
  made.push(dir);
  return dir;
};
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
const write = (root, file, text) => {
  mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  writeFileSync(path.join(root, file), text);
};
/* The machine key the review file is signed with lives in the scratch folder, never in the home folder. */
const KEY_HOME = scratch();
process.env.CANVAS_ANSWERS_FILE = path.join(KEY_HOME, "machine", "answers.json");

const declared = new Map([["home", {}], ["r6-tile-3-first", { flowId: "r6", label: "Tile 3", url: "/options/tile-3" }]]);

test("a note worked by removing its frame stays for the reviewer, neither refused nor let go", () => {
  const comments = [
    { id: "c112", screenId: "r5-step-4-first", note: "Remove this option", consumedAt: "2026-11-17T10:00:00Z", removedAt: "2026-11-17T10:00:00Z" },
    /* Never sent: only a note no Hand Off carried leaves with its frame (a sent one is kept, keep-comments.test.mjs). */
    { id: "c113", screenId: "r5-step-4-first", note: "Unread on the same frame", handedOffAt: null },
  ];
  const removed = (frame, id) => frame === "r5-step-4-first" && (id === undefined || id === "c112" || id === "c113");
  const plan = planPins({ comments, declared, successors: {}, removed });
  assert.deepEqual(plan.released.map((one) => one.id), ["c113"], "the other listed note leaves with the frame, as before");
  assert.deepEqual(plan.refused, []);
  assert.deepEqual(plan.moves, []);

  const unmarked = planPins({ comments: [{ ...comments[0], removedAt: undefined }], declared, successors: {} });
  assert.deepEqual(unmarked.refused.map((one) => one.frame), ["r5-step-4-first"], "without the mark the frame holds the capture");
});

test("the hint for a frame leaving with a note names both ways out and when each applies, and --remove-frame only with a map", () => {
  const plan = planPins({ comments: [{ id: "c112", screenId: "r5-step-4-first", note: "Remove this option" }], declared, successors: {} });
  const hint = remedyLine(plan, { mapped: true });
  assert.match(hint, /removed on the reviewer's word \(a note asked for it\): mark that note with drain\.mjs --ids <its id> --removed/);
  assert.match(hint, /explore-map\.mjs --remove-frame <frame> first/);
  const plain = remedyLine(plan);
  assert.match(plain, /drain\.mjs --ids <its id> --removed/);
  assert.match(plain, /once the frame is out of the declaration/);
  assert.ok(!plain.includes("explore-map.mjs"), "without a question map the hint names no explore-map.mjs step");
  assert.match(hint, /renamed, the same screen under a new id: name its new id/);
  assert.match(hint, /successors: \{ "r5-step-4-first": "<its new id>" \}/);
});

test("a move by successors records the address the note was written on", () => {
  const [moved] = applyMoves(
    [{ id: "c112", screenId: "r5-step-4-first", route: "/options/three-tiles", note: "Remove this option" }],
    [{ id: "c112", from: "r5-step-4-first", to: "r6-tile-3-first" }],
    declared,
  );
  assert.equal(moved.screenId, "r6-tile-3-first");
  assert.equal(moved.movedFrom, "r5-step-4-first");
  assert.equal(moved.movedFromRoute, "/options/three-tiles");
  assert.equal(moved.route, "/options/tile-3");
  const [again] = applyMoves([moved], [{ id: "c112", from: "r6-tile-3-first", to: "home" }], declared);
  assert.equal(again.movedFromRoute, "/options/three-tiles", "the first address is kept through a second move");
});

/* ------------------------------------------------------------------ options built in another app */

/** The canvas project: an exploration written by hand whose option frames are photographed from another app. */
async function canvasProject() {
  const root = scratch();
  write(root, "package.json", JSON.stringify({ name: "studio", private: true }));
  const option = (id) => ({ id, label: id, route: `/design-canvas/explore/workspace/r5/${id}`, app: "prototype" });
  const declaration = {
    title: "Workspace",
    viewport: { w: 1440, h: 900 },
    flows: [{ id: "ws", title: "Workspace", edges: [], screens: [{ id: "ws-rest", label: "Workspace", route: "/workspace" }] }],
    explorations: [{ id: "r5", surface: "Steps", title: "How many steps?", note: "n", round: 5, screens: [option("r5-step-4-first"), option("r5-step-3-first")] }],
  };
  write(root, "design-canvas/project/canvases/workspace.ts", `export const WorkspaceCanvas = ${JSON.stringify(declaration, null, 2)};\n`);
  write(root, "design-canvas/project/flows.ts", 'import { WorkspaceCanvas } from "./canvases/workspace";\n\nexport const CANVASES = {\n  workspace: WorkspaceCanvas,\n};\n');
  const { commentPaths, writeCommentFile } = await import(pathToFileURL(path.join(TOOL, "..", "core", "comment-file.mjs")).href);
  await writeCommentFile(commentPaths(path.join(root, "design-canvas"), "workspace"), {
    comments: [{ id: "c112", screenId: "r5-step-4-first", note: "Remove this option", createdAt: "2026-11-17T09:00:00Z", handedOffAt: "2026-11-17T09:10:00Z" }],
  });
  return root;
}

const removeFrame = (root, slug, frames) =>
  spawnSync(process.execPath, [path.join(TOOL, "explore-map.mjs"), "--canvas", slug, "--remove-frame", frames, "--project", root], {
    encoding: "utf8",
    env: { ...process.env },
  });

test("--remove-frame works in the project whose canvas photographs another app's options, and names --removed", async () => {
  const root = await canvasProject();
  const out = removeFrame(root, "workspace", "r5-step-4-first");
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.match(out.stdout, /c112 on r5-step-4-first: "Remove this option"/);
  assert.match(out.stdout, /drain\.mjs --canvas workspace --ids <its id> --removed/);
  assert.equal(removedQuestions(path.join(root, "design-canvas"), "workspace")("r5-step-4-first", "c112"), true);
});

test("--remove-frame in the project holding the map is refused with the command for the canvas's project", async () => {
  const canvasRoot = await canvasProject();
  const mapRoot = scratch();
  write(mapRoot, "package.json", JSON.stringify({ name: "prototype", private: true }));
  write(
    mapRoot,
    "design-canvas/project/explore/workspace-options/map.json",
    JSON.stringify({ questions: [{ id: "r5", title: "How many steps?" }], verdictsFrom: { project: path.relative(mapRoot, canvasRoot), canvas: "workspace" } }),
  );
  const out = removeFrame(mapRoot, "workspace-options", "r5-step-4-first");
  assert.equal(out.status, 1);
  assert.match(out.stderr, /photographed, and the reviewer's notes on them written, on the workspace canvas of /);
  assert.ok(out.stderr.includes(`${path.basename(canvasRoot)} --canvas workspace --remove-frame r5-step-4-first`), out.stderr);
  assert.match(out.stderr, /explore-map\.mjs --project \S+ --canvas workspace/);
  assert.ok(!existsSync(path.join(mapRoot, "design-canvas", "rounds")), "nothing was recorded in the map's project");
});
