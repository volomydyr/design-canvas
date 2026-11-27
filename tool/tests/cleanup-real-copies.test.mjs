/**
 * A hand-drawn copy is a copy (tool/cleanup.mjs `realCopies`, device-look.mjs `unlikePart` and `notOneControl`): the same kind of
 * control at about the part's size, drawn like the part's own picture, cut whole from its screen and never blank. Built from the
 * shapes a phone app's picture reading recorded as Icon Button copies: a tab bar item, a list row, a whole screen, a filter chip,
 * a blank gap and a control cut off by the screen's edge, none of which is a copy, beside two real icon buttons, which are.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

import { auditItems, realCopies } from "../cleanup.mjs";
import { jobOf } from "../components.mjs";
import { decodePng, encodePng, notOneControl, unlikePart } from "../device-look.mjs";

const SCALE = 2;
const LOOK = "rgb(240, 240, 240)|rgb(80, 80, 80)|0px none|0px|picture|44px||";

/** A picture of `w` by `h` points at SCALE, white, with rectangles `[x, y, w, h, gray]` in points painted on it. */
function picture(w, h, rects) {
  const W = w * SCALE;
  const H = h * SCALE;
  const data = Buffer.alloc(W * H * 4, 255);
  for (const [x, y, rw, rh, gray] of rects)
    for (let py = Math.max(0, y * SCALE); py < Math.min(H, (y + rh) * SCALE); py += 1)
      for (let px = Math.max(0, x * SCALE); px < Math.min(W, (x + rw) * SCALE); px += 1) {
        const at = (py * W + px) * 4;
        data[at] = data[at + 1] = data[at + 2] = gray;
      }
  return encodePng({ w: W, h: H, data });
}
/** An icon button at (x, y): a 44 point gray square with its icon in the middle. */
const iconButton = (x, y) => [
  [x, y, 44, 44, 240],
  [x + 14, y + 14, 16, 16, 80],
];

function project({ realCopies: copies = 2 } = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), "dc-real-copies-"));
  mkdirSync(path.join(dir, "shots", "_system", "icon-button"), { recursive: true });
  mkdirSync(path.join(dir, "shots", "records"), { recursive: true });
  /* The part's cell: 6 points of room round the 44 point control. */
  writeFileSync(path.join(dir, "shots", "_system", "icon-button", "variants--default--default.png"), picture(56, 56, iconButton(6, 6)));
  const system = {
    sets: [
      {
        id: "icon-button",
        name: "Icon Button",
        blocks: [{ id: "variants", rows: [{ id: "default", label: "Default" }], columns: [{ id: "default", label: "Default" }], cells: { "variants/default/default": { w: 56, h: 56, look: LOOK, hash: "p" } } }],
      },
    ],
  };
  const rects = [
    ...iconButton(10, 10),
    ...(copies > 1 ? iconButton(70, 10) : []),
    /* A tab bar item: an icon at its top, its label along its bottom, on white. */
    [134, 12, 20, 20, 80],
    [129, 46, 30, 6, 80],
    /* A list row with a title and a line under it. */
    [8, 90, 120, 10, 40],
    [8, 110, 80, 8, 120],
    /* A filter chip: a pill with a line of words. */
    [10, 160, 70, 38, 240],
    [18, 175, 54, 8, 60],
    /* A control the screen's edge cuts off. */
    ...iconButton(180, 220),
  ];
  writeFileSync(path.join(dir, "shots", "records", "today.png"), picture(200, 300, rects));
  const px = (x, y, w, h) => ({ x: x * SCALE, y: y * SCALE, w: w * SCALE, h: h * SCALE, by: null, look: "rgb(232, 232, 232)|rgb(80, 80, 80)|0px none|0px|picture|44px||" });
  const button = [
    px(10, 10, 44, 44),
    ...(copies > 1 ? [px(70, 10, 44, 44)] : []),
    px(124, 8, 40, 48),
    px(0, 80, 200, 50),
    px(0, 0, 200, 300),
    px(10, 160, 70, 38),
    px(100, 230, 44, 44),
    px(180, 220, 44, 44),
  ];
  const shots = [{ canvas: "records", screenId: "today", file: "today.png", w: 200, h: 300, copies: { button } }];
  return { dir, system, shots };
}

test("only real copies of Icon Button are kept: never a tab item, a row, a whole screen, a chip, a blank gap or a cut-off control", async () => {
  const { dir, system, shots } = project();
  const { shots: kept, dropped } = await realCopies({ canvasDir: dir, system, jobOf, shots });
  const boxes = kept.flatMap((one) => one.copies.button ?? []).map(({ x, y, w, h }) => [x, y, w, h]);
  assert.deepEqual(boxes, [
    [10, 10, 44, 44],
    [70, 10, 44, 44],
  ]);
  /* In points, with the picture's scale beside them, so a crop is cut from the right pixels and shown at its true size. */
  assert.equal(kept[0].scale, SCALE);
  const why = Object.fromEntries(dropped.map((one) => [`${one.box.x / SCALE},${one.box.y / SCALE}`, one.why]));
  assert.match(why["124,8"], /drawn like none/);
  assert.match(why["0,80"], /holds other controls|drawn like none/);
  assert.match(why["0,0"], /whole screen/);
  assert.match(why["10,160"], /drawn like none/);
  assert.match(why["100,230"], /blank/);
  assert.match(why["180,220"], /cut off/);

  const items = auditItems({ index: { components: {} }, system, shared: { button: system.sets[0] }, jobOf, shots: kept });
  const copies = items.filter((one) => one.kind === "copies");
  assert.equal(copies.length, 1);
  assert.match(copies[0].title, /^2 buttons look like Icon Button/);
  assert.equal(copies[0].crop.length, 2);
  assert.ok(copies[0].screens.every((one) => one.points));
});

test("one real copy is no item: a copies item needs at least two", async () => {
  const { dir, system, shots } = project({ realCopies: 1 });
  const { shots: kept } = await realCopies({ canvasDir: dir, system, jobOf, shots });
  const items = auditItems({ index: { components: {} }, system, shared: { button: system.sets[0] }, jobOf, shots: kept });
  assert.equal(items.filter((one) => one.kind === "copies").length, 0);
});

test("a box holding another, a whole screen and a cut-off box are never one control", () => {
  const bounds = { w: 400, h: 800 };
  const row = { x: 0, y: 100, w: 400, h: 70 };
  const button = { x: 340, y: 110, w: 44, h: 44 };
  assert.equal(notOneControl(row, [row, button], bounds), "it holds other controls");
  assert.equal(notOneControl(button, [row, button], bounds), null);
  assert.equal(notOneControl({ x: 0, y: 0, w: 400, h: 600 }, [], bounds), "it is a whole screen");
  assert.equal(notOneControl({ x: 380, y: 10, w: 44, h: 44 }, [], bounds), "it is cut off by the edge of its screen");
});

test("a list row is not a wide button of its size: its icon and words sit at its left, the button's label in its middle", () => {
  const wide = decodePng(picture(362, 68, [[0, 0, 362, 68, 250], [131, 28, 100, 12, 30]]));
  const row = decodePng(picture(362, 68, [[0, 0, 362, 68, 250], [4, 12, 44, 44, 230], [16, 24, 20, 20, 30], [64, 14, 170, 14, 30], [64, 40, 150, 12, 110]]));
  const label = decodePng(picture(362, 68, [[0, 0, 362, 68, 250], [126, 28, 110, 12, 30]]));
  assert.ok(unlikePart(row, wide, { copyScale: SCALE, partScale: SCALE }).includes("its icon or words sit elsewhere"));
  assert.deepEqual(unlikePart(label, wide, { copyScale: SCALE, partScale: SCALE }), []);
});
