/**
 * Tests for the shared-change rule judged by the pictures (`looks` in `nextWaiting`, `changedAreas` in new-frames.mjs).
 *
 * On an app built into one file every edit moves the one file under every screen, so the moved files cannot tell several fixes
 * from one shared change. The pictures can: each changed screen records the areas its picture changed in (`changedAreas`), and
 * only screens whose every changed area looks alike on more than SHARED_FRAMES screens are collapsed to one example.
 *
 *   node --test tool/tests/shared-change-pictures.test.mjs
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import * as newFrames from "../new-frames.mjs";

const { classifyFrames, nextWaiting, sayShared } = newFrames;

/* ------------------------------------------------------------------ the queue, from the areas each picture changed in */

/* A shot of a one-file app: every frame lists the same files, and the picture hash follows the file plus the frame's own look. */
const shot = (screenId, files, look = "") => ({
  screenId,
  hash: `${Object.values(files).join("+")}#${look}`,
  stamp: { decl: "d", sources: files, product: files },
});
const ids = (count, from = 1) => Array.from({ length: count }, (_, at) => `s-${at + from}`);

/* A look as `changedAreas` writes it, one per name: a name's own size (40 pixels from every other name's in width or height)
   keeps two names from ever looking alike. A raw look (anything with a colon) passes as it is. */
const sizes = new Map();
const look = (name) => {
  if (name.includes(":")) return name;
  if (!sizes.has(name)) sizes.set(name, `${30 + 40 * (sizes.size % 10)}x${20 + 40 * Math.floor(sizes.size / 10)}`);
  return `${sizes.get(name)}:${"fff".repeat(64)}:${"2ab".repeat(64)}`;
};

/* One capture: `areas` maps a frame to the areas its picture changed in, by name (what the capture records per changed frame). */
const run = ({ frames, areas, filesOf = () => ({ "public/app.js": "v" }), waiting = {}, looks = true }) => {
  const before = frames.map((id) => shot(id, Object.fromEntries(Object.keys(filesOf(id)).map((file) => [file, "v1"])), "before"));
  const after = frames.map((id) => shot(id, Object.fromEntries(Object.entries(filesOf(id)).map(([file, v]) => [file, `${v}2`])), (areas[id] ?? []).join(",")));
  const shared = [];
  const next = nextWaiting({
    waiting,
    frames: classifyFrames({ before, after }),
    before,
    after,
    declared: new Set(frames),
    viewed: true,
    shared,
    ...(looks ? { looks: new Map(Object.entries(areas).map(([id, list]) => [id, list.map(look)])) } : {}),
  });
  return { next, shared };
};

test("one-file app, a round of several fixes: every screen with a fix of its own waits as changed, the shared repaint once", () => {
  const frames = ids(12);
  /* s-1..s-8 show only the home page that every screen draws behind it; s-9..s-12 each show a fix of their own on top of it. */
  const areas = Object.fromEntries(frames.map((id, at) => [id, at < 8 ? ["home-footer"] : ["home-footer", `fix-${id}`]]));
  const { next, shared } = run({ frames, areas });
  assert.deepEqual(next, { "s-1": "changed", "s-9": "changed", "s-10": "changed", "s-11": "changed", "s-12": "changed" });
  assert.deepEqual(shared, [{ files: ["public/app.js"], frames: 8, example: "s-1", members: frames.slice(0, 8) }]);
});

test("34 different fixes on 34 screens of a one-file app: 34 changed marks, none collapsed", () => {
  const frames = ids(34);
  const areas = Object.fromEntries(frames.map((id) => [id, [`fix-${id}`]]));
  const { next, shared } = run({ frames, areas });
  assert.equal(Object.keys(next).length, 34);
  assert.ok(Object.values(next).every((mark) => mark === "changed"));
  assert.deepEqual(shared, []);
});

test("one shared-component edit on a one-file app (the same area on ten screens) still marks once", () => {
  const frames = ids(10);
  const areas = Object.fromEntries(frames.map((id) => [id, ["tab-bar"]]));
  const { next, shared } = run({ frames, areas });
  assert.deepEqual(next, { "s-1": "changed" });
  assert.deepEqual(shared, [{ files: ["public/app.js"], frames: 10, example: "s-1", members: frames }]);
  assert.equal(sayShared(shared)[0], "one change (public/app.js) reaches 10 screens: marked once, on s-1");
});

test("two shared changes that overlap: one example each, a frame already chosen stands for both", () => {
  const frames = ids(12);
  /* tab-bar on s-1..s-8, header on s-5..s-12. */
  const areas = Object.fromEntries(frames.map((id, at) => [id, [...(at < 8 ? ["tab-bar"] : []), ...(at >= 4 ? ["header"] : [])]]));
  const { next, shared } = run({ frames, areas });
  assert.deepEqual(next, { "s-1": "changed", "s-5": "changed" });
  assert.deepEqual(
    shared.map((one) => [one.frames, one.example]),
    [
      [8, "s-1"],
      [8, "s-5"],
    ],
  );
});

test("a changed screen whose areas were not recorded waits as changed: an unknown change is its own", () => {
  const frames = ids(8);
  const areas = Object.fromEntries(frames.filter((id) => id !== "s-4").map((id) => [id, ["tab-bar"]]));
  const { next } = run({ frames, areas });
  assert.deepEqual(next, { "s-1": "changed", "s-4": "changed" });
});

test("the pictures never collapse more than the files would: the same area under files of their own marks every screen", () => {
  const frames = ids(8);
  const areas = Object.fromEntries(frames.map((id) => [id, ["tab-bar"]]));
  const { next } = run({ frames, areas, filesOf: (id) => ({ [`app/${id}.tsx`]: "v" }) });
  assert.equal(Object.keys(next).length, 8);
});

test("a shared group in which a frame already waits as new gets no extra changed mark", () => {
  const frames = ids(8);
  const areas = Object.fromEntries(frames.map((id) => [id, ["tab-bar"]]));
  const { next, shared } = run({ frames, areas, waiting: { "s-3": "new" } });
  assert.deepEqual(next, { "s-3": "new" });
  assert.equal(shared[0].example, "s-3");
});

test("one shared change drawn a pixel apart on each screen (antialiasing) is still one change, marked once", () => {
  const frames = ids(8);
  /* The same 120 by 20 area, a pixel wider or taller on some screens and a level off in a few grid cells. */
  const jittered = (at) => {
    const cells = Array.from({ length: 64 }, (_, cell) => (cell === at * 3 ? "eee" : "fff")).join("");
    return `${120 + (at % 2)}x${20 + (at % 3 === 0 ? 1 : 0)}:${cells}:${"2ab".repeat(64)}`;
  };
  const areas = Object.fromEntries(frames.map((id, at) => [id, [jittered(at)]]));
  const { next, shared } = run({ frames, areas });
  assert.deepEqual(next, { "s-1": "changed" });
  assert.equal(shared[0].frames, 8);
});

test("specks are no change of their own: a shared frame with a stray pixel stays in its group, a frame of specks alone waits for nothing", () => {
  const frames = ids(9);
  const speck = "1x1:fff:000";
  const areas = Object.fromEntries(frames.map((id, at) => [id, at === 8 ? [speck, "2x2:ffffffffffff:000000000000"] : at === 2 ? ["tab-bar", speck] : ["tab-bar"]]));
  const { next } = run({ frames, areas });
  assert.deepEqual(next, { "s-1": "changed" });
});

test("without recorded areas (an older capture) the files decide, as before", () => {
  const frames = ids(8);
  const areas = Object.fromEntries(frames.map((id) => [id, [`fix-${id}`]]));
  const { next } = run({ frames, areas, looks: false });
  assert.deepEqual(next, { "s-1": "changed" });
});

/* ------------------------------------------------------------------ the areas, from two pictures */

const TOLERANCE = 32;
const WHITE = [255, 255, 255, 255];
const TEAL = [32, 169, 185, 255];
const GREY = [238, 238, 238, 255];
const INK = [20, 20, 20, 255];

/* A w by h picture as RGBA bytes, filled with `color`. */
const picture = (w, h, color = WHITE) => {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let at = 0; at < w * h; at += 1) data.set(color, at * 4);
  return { w, h, data };
};
const fill = (pic, { x, y, w, h }, color) => {
  for (let row = y; row < y + h; row += 1) for (let col = x; col < x + w; col += 1) pic.data.set(color, (row * pic.w + col) * 4);
  return pic;
};
/* A few strokes of "text" whose pattern depends on `seed`: a different title in the same place. */
const words = (pic, { x, y }, seed) => {
  for (let at = 0; at < 6; at += 1) fill(pic, { x: x + at * 9, y: y + ((seed * (at + 3)) % 5), w: 4 + ((seed + at) % 3), h: 8 }, INK);
  return pic;
};
const MID = [137, 137, 137, 255];
/* The same strokes with soft edges, half a pixel lower: one line of copy as it sits on another screen. */
const halfLower = (pic, { x, y }, seed) => {
  for (let at = 0; at < 6; at += 1) {
    const box = { x: x + at * 9, y: y + ((seed * (at + 3)) % 5), w: 4 + ((seed + at) % 3) };
    fill(pic, { ...box, h: 1 }, MID);
    fill(pic, { ...box, y: box.y + 1, h: 7 }, INK);
    fill(pic, { ...box, y: box.y + 8, h: 1 }, MID);
  }
  return pic;
};
const areasOf = (before, after, exclude = []) => newFrames.changedAreas(before.data, after.data, before.w, before.h, TOLERANCE, exclude);
const alike = (one, two) => one.length === two.length && one.every((area, at) => newFrames.alikeLooks(area.look, two[at].look));

test("the same change at two places, around different content, looks alike", () => {
  const one = () => words(picture(400, 800), { x: 30, y: 600 }, 1);
  const two = () => words(picture(400, 800), { x: 200, y: 40 }, 4);
  const a = areasOf(one(), fill(one(), { x: 40, y: 100, w: 120, h: 44 }, TEAL));
  const b = areasOf(two(), fill(two(), { x: 220, y: 500, w: 120, h: 44 }, TEAL));
  assert.equal(a.length, 1);
  assert.ok(alike(a, b));
  assert.deepEqual({ x: a[0].x, y: a[0].y, w: a[0].w, h: a[0].h, count: a[0].count }, { x: 40, y: 100, w: 120, h: 44, count: 5280 });
});

test("a header whose background changes looks alike on every screen, whatever title it carries", () => {
  const header = { x: 0, y: 0, w: 400, h: 56 };
  const screen = (seed, color) => words(fill(picture(400, 800), header, color), { x: 120, y: 24 }, seed);
  assert.ok(alike(areasOf(screen(1, WHITE), screen(1, GREY)), areasOf(screen(3, WHITE), screen(3, GREY))));
});

test("one copy edit drawn half a pixel apart on two screens looks alike; another copy edit in the same place does not", () => {
  const here = areasOf(words(picture(400, 800), { x: 40, y: 100 }, 2), words(picture(400, 800), { x: 40, y: 100 }, 7));
  const there = areasOf(halfLower(picture(400, 800), { x: 40, y: 300 }, 2), halfLower(picture(400, 800), { x: 40, y: 300 }, 7));
  const other = areasOf(words(picture(400, 800), { x: 40, y: 100 }, 2), words(picture(400, 800), { x: 40, y: 100 }, 4));
  assert.ok(alike(here, there));
  assert.ok(!alike(here, other));
});

test("different fixes do not look alike: a copy change and a color change in the same place", () => {
  const base = () => words(picture(400, 800), { x: 40, y: 300 }, 2);
  const copy = areasOf(base(), words(fill(base(), { x: 40, y: 300, w: 60, h: 12 }, WHITE), { x: 40, y: 300 }, 7));
  const color = areasOf(base(), fill(base(), { x: 40, y: 300, w: 60, h: 12 }, TEAL));
  assert.ok(!alike(copy, color));
});

test("two changes far apart on one screen are two areas", () => {
  const after = fill(fill(picture(400, 800), { x: 20, y: 20, w: 50, h: 20 }, TEAL), { x: 300, y: 700, w: 60, h: 30 }, GREY);
  assert.equal(areasOf(picture(400, 800), after).length, 2);
});

test("what moves on its own is left out: a change only inside an excluded box has no area", () => {
  const after = fill(picture(400, 800), { x: 20, y: 20, w: 50, h: 20 }, TEAL);
  assert.deepEqual(areasOf(picture(400, 800), after, [{ x: 10, y: 10, w: 80, h: 40 }]), []);
});

test("self-contained: the function rebuilt from its own source text (as the capture's browser receives it) gives the same areas", () => {
  const rebuilt = new Function(`return (${newFrames.changedAreas.toString()})`)();
  const before = words(picture(400, 800), { x: 30, y: 30 }, 5);
  const after = fill(words(picture(400, 800), { x: 30, y: 30 }, 5), { x: 100, y: 400, w: 80, h: 30 }, TEAL);
  assert.deepEqual(rebuilt(before.data, after.data, 400, 800, TOLERANCE, []), areasOf(before, after));
});

test("an empty map of areas (a capture whose change report did not run) leaves the files to decide", () => {
  const frames = ids(8);
  const before = frames.map((id) => shot(id, { "public/app.js": "v1" }, "before"));
  const after = frames.map((id) => shot(id, { "public/app.js": "v2" }, id));
  const next = nextWaiting({ waiting: {}, frames: classifyFrames({ before, after }), before, after, declared: new Set(frames), viewed: true, looks: new Map() });
  assert.deepEqual(next, { "s-1": "changed" });
});
