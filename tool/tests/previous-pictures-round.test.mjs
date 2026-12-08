/**
 * The earlier picture through a review: the capture stamps when it last changed the frame's picture under the record
 * (`changedAt`), which tells the canvas the round the change belongs to, and the picture stays on disk while the record stands:
 * through the reviewer's verdicts and a later capture that leaves the frame alone or retakes it in the same look, until a later
 * capture changes the frame or the frame leaves the canvas.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

import { keepPrevious, keepSystemPrevious, previousDir, readPrevious, readSystemPrevious } from "../previous-pictures.mjs";

const hashOf = (bytes) => createHash("sha256").update(bytes).digest("hex").slice(0, 16);
const A = Buffer.from("picture A");
const B = Buffer.from("picture B");
const C = Buffer.from("picture C");
const was = new Map([["home", { screenId: "home", w: 1440, h: 900 }], ["list", { screenId: "list", w: 1440, h: 900 }]]);
const run = (canvasDir, frames, extra = {}) =>
  keepPrevious({ canvasDir, slug: "tasks", inputs: new Map(frames.map(([id, before, after]) => [id, { before, after, size: { w: 1440, h: 900 } }])), was, ...extra });

test("the record names when the capture last changed the frame, and the picture stays until a later change replaces it", () => {
  const root = mkdtempSync(path.join(tmpdir(), "previous-round-"));
  const canvasDir = path.join(root, "design-canvas");
  const file = path.join(previousDir(canvasDir, "tasks"), "home.webp");
  try {
    const first = new Date("2026-11-10T10:00:00.000Z");
    run(canvasDir, [["home", A, B]], { measured: [{ id: "home", status: "changed" }], now: first });
    assert.equal(readPrevious(canvasDir, "tasks").frames.home.changedAt, first.toISOString(), "kept: the change is stamped");
    assert.ok(existsSync(file));

    /* The reviewer approved and the note was deleted; a capture of another frame leaves this one's record and picture alone. */
    run(canvasDir, [["list", A, C]], { measured: [{ id: "list", status: "changed" }], now: new Date("2026-11-10T11:00:00.000Z"), declared: new Set(["home", "list"]) });
    assert.equal(readPrevious(canvasDir, "tasks").frames.home.changedAt, first.toISOString());
    assert.deepEqual(readFileSync(file), A, "the earlier picture is still on disk");

    /* Retaken in the same look (new bytes, no change): the earlier picture moves on with it, the change's time stays. */
    const same = Buffer.from("picture B, same look");
    run(canvasDir, [["home", B, same]], { measured: [{ id: "home", status: "identical" }], now: new Date("2026-11-10T12:00:00.000Z") });
    const repointed = readPrevious(canvasDir, "tasks").frames.home;
    assert.equal(repointed.current, hashOf(same));
    assert.equal(repointed.changedAt, first.toISOString(), "a retake in the same look is no change of the frame");
    assert.deepEqual(readFileSync(file), A);

    /* Changed again while a worked note waits: the earlier picture stays, the change is stamped anew. */
    const later = new Date("2026-11-10T13:00:00.000Z");
    run(canvasDir, [["home", same, C]], { measured: [{ id: "home", status: "changed" }], comments: [{ id: "c1", screenId: "home", consumedAt: "x" }], now: later });
    assert.equal(readPrevious(canvasDir, "tasks").frames.home.changedAt, later.toISOString(), "a change kept under the same earlier picture is stamped");
    assert.deepEqual(readFileSync(file), A);

    /* The next round, nothing waiting: the picture the reviewer saw becomes the earlier one. */
    run(canvasDir, [["home", C, B]], { measured: [{ id: "home", status: "changed" }], now: new Date("2026-11-10T14:00:00.000Z") });
    assert.deepEqual(readFileSync(file), C, "replaced by the next round's earlier picture");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a Design System card's record names when its cells last changed, so its hold follows the same round", () => {
  const root = mkdtempSync(path.join(tmpdir(), "previous-round-system-"));
  const canvasDir = path.join(root, "design-canvas");
  try {
    const set = (hash) => ({ id: "button", blocks: [{ id: "b", cells: { "b/r/c": { hash } } }] });
    mkdirSync(path.join(canvasDir, "shots", "_system", "button"), { recursive: true });
    writeFileSync(path.join(canvasDir, "shots", "_system", "button", "b--r--c.png"), Buffer.from("cell one"));
    const first = new Date("2026-11-10T10:00:00.000Z");
    keepSystemPrevious({ canvasDir, before: [set("one")], after: [set("two")], replacing: new Set(["button"]), now: first });
    assert.equal(readSystemPrevious(canvasDir).sets.button.changedAt, first.toISOString());
    /* Changed again before the reviewer saw it: the earlier cells stay, the change is stamped anew. */
    const later = new Date("2026-11-10T11:00:00.000Z");
    keepSystemPrevious({ canvasDir, before: [set("two")], after: [set("three")], replacing: new Set(["button"]), waiting: { "system:button": "changed" }, now: later });
    assert.equal(readSystemPrevious(canvasDir).sets.button.changedAt, later.toISOString());
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("only a picture the reviewer was shown becomes an earlier picture: a refused or retaken round's pictures never do", async () => {
  const { readPassed, recordPassed } = await import("../passed-state.mjs");
  const root = mkdtempSync(path.join(tmpdir(), "previous-shown-"));
  const canvasDir = path.join(root, "design-canvas");
  const shots = path.join(canvasDir, "shots", "tasks");
  const put = (id, bytes) => {
    mkdirSync(shots, { recursive: true });
    writeFileSync(path.join(shots, `${id}.webp`), bytes);
  };
  /* One capture run over the canvas as it is on disk, judged against its last passed round. */
  const capture = (frames) => {
    run(canvasDir, frames, { measured: frames.map(([id]) => ({ id, status: "changed" })), passed: readPassed(canvasDir, "tasks") });
    for (const [id, , after] of frames) put(id, after);
  };
  try {
    /* The canvas passed once with the original screen; the first exploration's option is not on it yet. */
    put("list", A);
    recordPassed(canvasDir, "tasks");
    /* The option's first round: taken, refused, retaken. Its first picture never reached the canvas. */
    put("home", B);
    capture([["home", B, C]]);
    assert.equal(readPrevious(canvasDir, "tasks").frames.home, undefined, "a refused round's picture is no before");
    recordPassed(canvasDir, "tasks");

    /* The next round changes the option the reviewer has seen: that picture is the before. */
    const D = Buffer.from("picture D");
    capture([["home", C, D]]);
    assert.equal(readPrevious(canvasDir, "tasks").frames.home.hash, hashOf(C));
    /* A retake inside that round keeps the shown picture as the before and moves it on to the newest one. */
    const E = Buffer.from("picture E");
    capture([["home", D, E]]);
    assert.equal(readPrevious(canvasDir, "tasks").frames.home.hash, hashOf(C));
    assert.equal(readPrevious(canvasDir, "tasks").frames.home.current, hashOf(E));

    /* A canvas never passed showed nothing, so nothing is kept. */
    rmSync(path.join(canvasDir, "rounds"), { recursive: true, force: true });
    rmSync(previousDir(canvasDir, "tasks"), { recursive: true, force: true });
    capture([["list", A, B]]);
    assert.equal(readPrevious(canvasDir, "tasks").frames.list, undefined);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
