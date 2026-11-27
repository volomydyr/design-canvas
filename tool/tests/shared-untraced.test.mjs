/**
 * The "marked once" rule for frames whose files cannot be traced: frames photographed from another app (`foreign`), such as
 * exploration options built in another app.
 *
 *   node --test tool/tests/shared-untraced.test.mjs
 *
 * Such a frame's stamp lists no product file (`frameStamp` keeps `product` empty for a frame of another app), so its changed
 * picture is its edit (`otherAppWork`) and the moved file set is empty. The file rule then never collapsed it: one edit to a shared
 * file of the other app marked every frame of the section changed and printed no line. Now, inside one section, more than
 * SHARED_FRAMES frames that changed at the same place, alike, with close pixel deltas are one change, marked once, with its line.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { classifyFrames, nextWaiting, sayShared } from "../new-frames.mjs";

/* A frame of another app: a declaration stamp and no product files, as `frameStamp` writes it. */
const shot = (screenId, hash) => ({ screenId, hash, stamp: { decl: `d-${screenId}`, product: {}, sources: {} } });
/* A changed area as the capture records it: its look (size, then the before and after grids) and its place. */
const PILL = `40x18:${"fff".repeat(64)}:${"2ab".repeat(64)}`;
const area = (x = 1200, y = 40, look = PILL) => ({ look, x, y, w: 40, h: 18 });

function capture({ frames, sections, areasOf, deltaOf }) {
  const before = frames.map((id) => shot(id, `${id}-before`));
  const after = frames.map((id) => shot(id, `${id}-after`));
  const shared = [];
  const next = nextWaiting({
    waiting: {},
    frames: classifyFrames({ before, after }),
    before,
    after,
    declared: new Set(frames),
    viewed: true,
    shared,
    foreign: new Set(frames),
    looks: new Map(frames.map((id) => [id, areasOf(id)])),
    sections: new Map(frames.map((id) => [id, sections(id)])),
    deltas: new Map(frames.map((id) => [id, deltaOf(id)])),
  });
  return { next, shared };
}

const TILE = ["advanced", "closeup", "first", "first--phone", "first--tablet", "male", "presets", "set", "unsaved"].map((name) => `r6-tile-3-${name}`);

test("one edit in another app's shared file, on nine frames of one section: marked once, with its line", () => {
  const frames = [...TILE, "r8-change-pencil"];
  const { next, shared } = capture({
    frames,
    sections: (id) => (id.startsWith("r6-") ? "r6-tile-3" : "r8-change"),
    areasOf: () => [area()],
    deltaOf: (id) => (id === "r8-change-pencil" ? 0.36 : 0.35),
  });
  assert.deepEqual(next, { "r6-tile-3-advanced": "changed", "r8-change-pencil": "changed" });
  /* An untraced group names its frames too, so each keeps its earlier picture as a traced group's do. */
  assert.deepEqual(shared, [{ files: [], frames: 9, example: "r6-tile-3-advanced", members: TILE, section: "r6-tile-3" }]);
  assert.deepEqual(sayShared(shared), ["one change (the same change at the same place across section r6-tile-3) reaches 9 screens: marked once, on r6-tile-3-advanced"]);
});

test("frames of one section that changed in different places, or by very different amounts, each wait as changed", () => {
  const places = capture({
    frames: TILE,
    sections: () => "r6-tile-3",
    areasOf: (id) => [area(TILE.indexOf(id) * 100)],
    deltaOf: () => 0.35,
  });
  assert.equal(Object.keys(places.next).length, 9);
  assert.deepEqual(places.shared, []);

  const amounts = capture({ frames: TILE, sections: () => "r6-tile-3", areasOf: () => [area()], deltaOf: (id) => 0.35 + TILE.indexOf(id) * 2 });
  assert.equal(Object.keys(amounts.next).length, 9);
});

test("five frames are not more than five: each waits as changed, as for traced files", () => {
  const frames = TILE.slice(0, 5);
  const { next, shared } = capture({ frames, sections: () => "r6-tile-3", areasOf: () => [area()], deltaOf: () => 0.35 });
  assert.equal(Object.keys(next).length, 5);
  assert.deepEqual(shared, []);
});

test("the same change spread over two sections of five never adds up across sections", () => {
  const frames = [...TILE.slice(0, 5), ...TILE.slice(0, 5).map((id) => id.replace("r6-tile-3", "r7-tile-4"))];
  const { next, shared } = capture({ frames, sections: (id) => id.slice(0, 9), areasOf: () => [area()], deltaOf: () => 0.35 });
  assert.equal(Object.keys(next).length, 10);
  assert.deepEqual(shared, []);
});

test("without a change report, frames of one section with the same small delta are one change", () => {
  const frames = TILE;
  const before = frames.map((id) => shot(id, `${id}-before`));
  const after = frames.map((id) => shot(id, `${id}-after`));
  const shared = [];
  const next = nextWaiting({
    waiting: {},
    frames: classifyFrames({ before, after }),
    before,
    after,
    declared: new Set(frames),
    viewed: true,
    shared,
    foreign: new Set(frames),
    sections: new Map(frames.map((id) => [id, "r6-tile-3"])),
    deltas: new Map(frames.map((id) => [id, 0.35])),
  });
  assert.deepEqual(next, { "r6-tile-3-advanced": "changed" });
  assert.equal(shared[0].frames, 9);
});
