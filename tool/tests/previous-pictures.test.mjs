/**
 * The picture each frame had before its last change (tool/previous-pictures.mjs), kept by the capture for the canvas's hold to see
 * before, and served by the shots route only under the picture it came before.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { encodePng } from "../device-look.mjs";
import { cellsSignature, keepPrevious, keepSystemPrevious, nextPrevious, previousBytes, previousDir, readPrevious, readSystemPrevious, stillUnseen, systemPreviousDir } from "../previous-pictures.mjs";

const SKILL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const hashOf = (bytes) => createHash("sha256").update(bytes).digest("hex").slice(0, 16);
/* Stand-ins for pictures: only their bytes matter here. */
const A = Buffer.from("picture A");
const B = Buffer.from("picture B");
const C = Buffer.from("picture C");
const D = Buffer.from("picture D");
const was = new Map([["home", { screenId: "home", w: 1440, h: 900 }], ["list", { screenId: "list", w: 1440, h: 1200, scale: 2 }]]);

const project = () => {
  const root = mkdtempSync(path.join(tmpdir(), "previous-pictures-"));
  return { canvasDir: path.join(root, "design-canvas"), done: () => rmSync(root, { recursive: true, force: true }) };
};
const run = (canvasDir, frames, extra = {}) =>
  keepPrevious({
    canvasDir,
    slug: "tasks",
    inputs: new Map(frames.map(([id, before, after]) => [id, { before, after, size: { w: 1440, h: 900 } }])),
    measured: frames.map(([id, before, after]) => ({ id, status: !before ? "new" : before.equals(after) ? "identical" : "changed" })),
    was,
    declared: new Set(["home", "list", "about"]),
    ...extra,
  });

test("a changed frame keeps the picture it replaced, named by the picture it came before", () => {
  const { canvasDir, done } = project();
  try {
    const out = run(canvasDir, [["home", A, B]]);
    assert.deepEqual(out.set, ["home"]);
    const record = readPrevious(canvasDir, "tasks").frames.home;
    assert.equal(record.hash, hashOf(A));
    assert.equal(record.current, hashOf(B));
    assert.deepEqual([record.w, record.h], [1440, 900]);
    assert.ok(readFileSync(path.join(previousDir(canvasDir, "tasks"), "home.webp")).equals(A));
  } finally {
    done();
  }
});

test("a later capture of other frames leaves an earlier picture in place (a round's own folder is cleared every run)", () => {
  const { canvasDir, done } = project();
  try {
    run(canvasDir, [["home", A, B]]);
    run(canvasDir, [["list", C, D]]);
    const frames = readPrevious(canvasDir, "tasks").frames;
    assert.equal(frames.home.hash, hashOf(A));
    assert.equal(frames.list.hash, hashOf(C));
    assert.equal(frames.list.scale, 2, "the earlier picture's own scale, from the manifest it was taken under");
  } finally {
    done();
  }
});

test("a new frame and an identical retake keep nothing", () => {
  const { canvasDir, done } = project();
  try {
    const out = run(canvasDir, [["home", null, A], ["list", B, B]]);
    assert.deepEqual(out, { set: [], repointed: [], removed: [] });
    assert.equal(existsSync(previousDir(canvasDir, "tasks")), false);
  } finally {
    done();
  }
});

test("the same look in new bytes moves the earlier picture on to the new current one", () => {
  const { canvasDir, done } = project();
  try {
    run(canvasDir, [["home", A, B]]);
    const out = keepPrevious({
      canvasDir,
      slug: "tasks",
      inputs: new Map([["home", { before: B, after: C }]]),
      measured: [{ id: "home", status: "identical" }],
      declared: new Set(["home"]),
    });
    assert.deepEqual(out.repointed, ["home"]);
    const record = readPrevious(canvasDir, "tasks").frames.home;
    assert.equal(record.hash, hashOf(A));
    assert.equal(record.current, hashOf(C));
  } finally {
    done();
  }
});

test("a frame changed again before the reviewer went through it keeps the picture they saw", () => {
  const { canvasDir, done } = project();
  try {
    run(canvasDir, [["home", A, B]]);
    /* Waiting as changed: seen, changed since, not approved. */
    run(canvasDir, [["home", B, C]], { waiting: { home: "changed" } });
    assert.equal(readPrevious(canvasDir, "tasks").frames.home.hash, hashOf(A));
    assert.equal(readPrevious(canvasDir, "tasks").frames.home.current, hashOf(C));
    /* Approved: the next change starts from the picture approved. */
    run(canvasDir, [["home", C, D]], { waiting: {} });
    assert.equal(readPrevious(canvasDir, "tasks").frames.home.hash, hashOf(C));
  } finally {
    done();
  }
});

test("a note's frame: the picture the note was drawn on stays until the reviewer closes or reopens it", () => {
  const { canvasDir, done } = project();
  try {
    const drawn = [{ id: "c1", screenId: "home", shotHash: hashOf(A) }];
    run(canvasDir, [["home", A, B]], { comments: drawn });
    assert.equal(readPrevious(canvasDir, "tasks").frames.home.hash, hashOf(A));
    /* Fixed again before the note was even marked worked: the reviewer never saw B. */
    run(canvasDir, [["home", B, C]], { comments: drawn });
    assert.equal(readPrevious(canvasDir, "tasks").frames.home.hash, hashOf(A));
    /* Worked and waiting for the reviewer: still A. */
    run(canvasDir, [["home", C, D]], { comments: [{ ...drawn[0], consumedAt: "2026-11-17T10:00:00.000Z" }] });
    assert.equal(readPrevious(canvasDir, "tasks").frames.home.hash, hashOf(A));
    /* Reopened on D (its picture is now D): the next fix starts from D. */
    run(canvasDir, [["home", D, A]], { comments: [{ ...drawn[0], shotHash: hashOf(D) }] });
    assert.equal(readPrevious(canvasDir, "tasks").frames.home.hash, hashOf(D));
  } finally {
    done();
  }
});

test("a retry of a round that did not pass keeps the picture the round started from", () => {
  const { canvasDir, done } = project();
  try {
    run(canvasDir, [["home", A, B]]);
    keepPrevious({
      canvasDir,
      slug: "tasks",
      inputs: new Map([["home", { before: B, after: C }]]),
      measured: [{ id: "home", status: "changed", sinceFirstAttempt: true }],
      declared: new Set(["home"]),
    });
    assert.equal(readPrevious(canvasDir, "tasks").frames.home.hash, hashOf(A));
  } finally {
    done();
  }
});

test("a change no second shot confirmed is no change, and a removed frame takes its earlier picture with it", () => {
  const { canvasDir, done } = project();
  try {
    run(canvasDir, [["home", A, B], ["list", C, D]]);
    keepPrevious({
      canvasDir,
      slug: "tasks",
      inputs: new Map([["home", { before: B, after: C }]]),
      measured: [{ id: "home", status: "changed", areas: [] }],
      declared: new Set(["home"]),
    });
    const frames = readPrevious(canvasDir, "tasks").frames;
    assert.equal(frames.home.hash, hashOf(A));
    assert.equal(frames.list, undefined);
    assert.equal(existsSync(path.join(previousDir(canvasDir, "tasks"), "list.webp")), false);
    assert.equal(previousBytes(canvasDir, "tasks") > 0, true);
  } finally {
    done();
  }
});

test("a frame of a shared change marked once keeps its first earlier picture while the marked example waits", () => {
  const { canvasDir, done } = project();
  try {
    /* home and list change together; list is the example that waits as changed. */
    run(canvasDir, [["home", A, B]], { groups: new Map([["home", "list"], ["list", "list"]]) });
    assert.equal(readPrevious(canvasDir, "tasks").frames.home.example, "list");
    run(canvasDir, [["home", B, C]], { waiting: { list: "changed" } });
    assert.equal(readPrevious(canvasDir, "tasks").frames.home.hash, hashOf(A));
    /* The example approved: the next change starts from the picture as it is. */
    run(canvasDir, [["home", C, D]], { waiting: {} });
    assert.equal(readPrevious(canvasDir, "tasks").frames.home.hash, hashOf(C));
  } finally {
    done();
  }
});

test("a renamed frame (successors) takes its earlier picture under its new name", () => {
  const { canvasDir, done } = project();
  try {
    run(canvasDir, [["home", A, B]]);
    /* Renamed home -> about and retaken: its old picture B came before C; it waits as changed under its old name. */
    keepPrevious({
      canvasDir,
      slug: "tasks",
      inputs: new Map([["about", { before: B, after: C }]]),
      measured: [{ id: "about", status: "changed" }],
      waiting: { home: "changed" },
      declared: new Set(["about"]),
      renamed: new Map([["about", "home"]]),
    });
    const frames = readPrevious(canvasDir, "tasks").frames;
    assert.equal(frames.home, undefined);
    assert.equal(frames.about.hash, hashOf(A), "still unseen under its old name, so the picture first seen stays");
    assert.equal(frames.about.current, hashOf(C));
    assert.ok(existsSync(path.join(previousDir(canvasDir, "tasks"), "about.webp")));
  } finally {
    done();
  }
});

test("a frame removed and declared again starts with no earlier picture", () => {
  const { canvasDir, done } = project();
  try {
    run(canvasDir, [["home", A, B]]);
    run(canvasDir, [["list", C, D]], { declared: new Set(["list"]) });
    assert.equal(readPrevious(canvasDir, "tasks").frames.home, undefined);
    run(canvasDir, [["home", null, B]]);
    assert.equal(readPrevious(canvasDir, "tasks").frames.home, undefined);
  } finally {
    done();
  }
});

test("the rules, alone", () => {
  assert.equal(nextPrevious({ record: undefined, replacedHash: "a", changed: true, unseen: true }), "set");
  assert.equal(nextPrevious({ record: { current: "b" }, replacedHash: "a", changed: true, unseen: true }), "set");
  assert.equal(nextPrevious({ record: { current: "a" }, replacedHash: "a", changed: false, unseen: false }), "repoint");
  assert.equal(nextPrevious({ record: { current: "z" }, replacedHash: "a", changed: false, unseen: false }), "none");
  assert.equal(stillUnseen({ id: "home", comments: [{ screenId: "home", kind: "like", consumedAt: "x" }], replacedHash: "a" }), false);
  assert.equal(stillUnseen({ id: "home", waiting: { home: "new" }, replacedHash: "a" }), false);
});

test("the capture keeps the earlier pictures after its change report, against the review file as it found it", () => {
  const source = readFileSync(path.join(SKILL, "tool", "capture.mjs"), "utf8");
  const keep = source.indexOf("keepPrevious({");
  assert.ok(keep > 0, "capture.mjs calls keepPrevious");
  assert.ok(keep > source.indexOf("measured = await reportVisualChange("), "after the change report");
  assert.ok(source.indexOf("found = await readCommentFile(REVIEW)") < source.indexOf("await saveComments({ declaredIds, lineage, before: previous.shots"), "against the review file as the run found it");
  assert.ok(keep > source.indexOf("await saveComments({ declaredIds, lineage, before: previous.shots"), "with the shared changes the run marked once");
});

test("the folder is beside the canvas's pictures", () => {
  assert.equal(previousDir("/x/design-canvas", "tasks"), path.join("/x/design-canvas", "shots", "tasks", "previous"));
});

/* The Design System's cards: their cells before the run writes their folders again. */
const set = (id, hashes) => ({ id, name: id, group: "Buttons", blocks: [{ id: "b", cells: Object.fromEntries(Object.entries(hashes).map(([key, hash]) => [key, { w: 10, h: 10, hash }])) }] });
const cellFiles = (canvasDir, id, files) => {
  const dir = path.join(canvasDir, "shots", "_system", id);
  mkdirSync(dir, { recursive: true });
  for (const [name, text] of Object.entries(files)) writeFileSync(path.join(dir, name), text);
};

test("a changed Design System card keeps its cells as they were, named by the cells they came before", () => {
  const { canvasDir, done } = project();
  try {
    const before = [set("button", { "b/r/c": "a1" }), set("badge", { "b/r/c": "z1" })];
    const after = [set("button", { "b/r/c": "a2", "b/s/c": "b2" }), set("badge", { "b/r/c": "z1" })];
    cellFiles(canvasDir, "button", { "b--r--c.png": "button as it was" });
    const out = keepSystemPrevious({ canvasDir, before, after, replacing: new Set(["button", "badge"]) });
    assert.deepEqual(out.set, ["button"], "the unchanged badge keeps nothing");
    const kept = readSystemPrevious(canvasDir).sets.button;
    assert.equal(kept.hash, cellsSignature(before[0]));
    assert.equal(kept.current, cellsSignature(after[0]));
    assert.deepEqual(kept.cells, ["b/r/c"]);
    assert.equal(readFileSync(path.join(systemPreviousDir(canvasDir), "button", "b--r--c.png"), "utf8"), "button as it was");
  } finally {
    done();
  }
});

test("a card changed again while it waits as changed keeps the cells first seen; a card gone takes its cells with it", () => {
  const { canvasDir, done } = project();
  try {
    cellFiles(canvasDir, "button", { "b--r--c.png": "first" });
    keepSystemPrevious({ canvasDir, before: [set("button", { "b/r/c": "a1" })], after: [set("button", { "b/r/c": "a2" })], replacing: new Set(["button"]) });
    cellFiles(canvasDir, "button", { "b--r--c.png": "second" });
    keepSystemPrevious({
      canvasDir,
      before: [set("button", { "b/r/c": "a2" })],
      after: [set("button", { "b/r/c": "a3" })],
      replacing: new Set(["button"]),
      waiting: { "system:button": "changed" },
    });
    const kept = readSystemPrevious(canvasDir).sets.button;
    assert.equal(kept.hash, cellsSignature(set("button", { "b/r/c": "a1" })));
    assert.equal(kept.current, cellsSignature(set("button", { "b/r/c": "a3" })));
    assert.equal(readFileSync(path.join(systemPreviousDir(canvasDir), "button", "b--r--c.png"), "utf8"), "first");
    keepSystemPrevious({ canvasDir, before: [], after: [], replacing: new Set() });
    assert.equal(readSystemPrevious(canvasDir).sets.button, undefined);
    assert.equal(existsSync(path.join(systemPreviousDir(canvasDir), "button")), false);
  } finally {
    done();
  }
});

test("a card's earlier cells kept for rendering noise alone are dropped on the next run; a real change stays", () => {
  const { canvasDir, done } = project();
  try {
    const png = (bottom) => {
      const data = new Uint8Array(40 * 20 * 4).fill(255);
      for (let i = 40 * 17 * 4; i < data.length; i += 4) data.set([bottom, bottom, bottom, 255], i);
      return encodePng({ w: 40, h: 20, data });
    };
    /* As a capture before noise was told apart kept them: the cells now are the earlier ones but 2 levels off at the bottom. */
    const record = (id, earlier, now) => {
      mkdirSync(path.join(systemPreviousDir(canvasDir), id), { recursive: true });
      writeFileSync(path.join(systemPreviousDir(canvasDir), id, "b--r--c.png"), earlier);
      cellFiles(canvasDir, id, { "b--r--c.png": now });
    };
    record("card", png(255), png(253));
    record("chart", png(255), png(120));
    const sets = { card: { hash: "x1", current: "c1", cells: ["b/r/c"], at: "2026-11-26T15:19:23.000Z" }, chart: { hash: "x2", current: "c2", cells: ["b/r/c"], at: "2026-11-26T15:19:23.000Z" } };
    writeFileSync(path.join(systemPreviousDir(canvasDir), "index.json"), JSON.stringify({ sets }));
    const out = keepSystemPrevious({ canvasDir, before: [set("card", { "b/r/c": "c" }), set("chart", { "b/r/c": "d" })], after: [set("card", { "b/r/c": "c" }), set("chart", { "b/r/c": "d" })], replacing: new Set() });
    assert.deepEqual(out.removed, ["card"]);
    assert.deepEqual(Object.keys(readSystemPrevious(canvasDir).sets), ["chart"]);
    assert.equal(existsSync(path.join(systemPreviousDir(canvasDir), "card")), false);
  } finally {
    done();
  }
});

test("the Design System capture keeps the cards' earlier cells before it writes their folders again", () => {
  const source = readFileSync(path.join(SKILL, "tool", "system-capture.mjs"), "utf8");
  const keep = source.indexOf("keepSystemPrevious({");
  assert.ok(keep > 0);
  assert.ok(keep < source.indexOf("for (const [id, files] of staged) {"));
});
