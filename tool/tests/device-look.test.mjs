/**
 * A control's look read from a phone picture (tool/device-look.mjs): PNG read and written in Node, the look (fill, text color,
 * border, corners, height) in the web look's form, pictures alike at the change report's tolerance, and the controls a screen
 * draws that look like none of their part's variants. Pictures are drawn here, pixel by pixel; no browser, no device.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";

import { styleOf } from "../copy-crops.mjs";
import {
  blankImage,
  cropImage,
  decodePicture,
  decodePng,
  encodePng,
  isPictureLook,
  lookString,
  pictureCopies,
  pictureLook,
  sameLookGroups,
  samePartLook,
  trimImage,
} from "../device-look.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));

/* ------------------------------------------------------------------ drawing, for the tests */

const blankPicture = (w, h, color = [255, 255, 255]) => {
  const data = new Uint8Array(w * h * 4);
  for (let at = 0; at < w * h; at += 1) data.set([...color, 255], at * 4);
  return { w, h, data };
};
/** A rectangle with rounded corners, pixel centers inside it painted. */
const roundRect = (image, { x, y, w, h, r = 0 }, color) => {
  for (let py = Math.max(0, y); py < Math.min(image.h, y + h); py += 1)
    for (let px = Math.max(0, x); px < Math.min(image.w, x + w); px += 1) {
      const cx = px + 0.5;
      const cy = py + 0.5;
      const nx = Math.min(Math.max(cx, x + r), x + w - r);
      const ny = Math.min(Math.max(cy, y + r), y + h - r);
      if ((cx - nx) ** 2 + (cy - ny) ** 2 <= r * r) image.data.set([...color, 255], (py * image.w + px) * 4);
    }
};
/** A button drawn at `scale`: a border, a fill inside it, and a block of words in the middle; boxes in points. */
const button = (image, scale, { x, y, w, h, r = 0, fill, text = null, border = null }) => {
  const s = (v) => Math.round(v * scale);
  if (border) roundRect(image, { x: s(x), y: s(y), w: s(w), h: s(h), r: s(r) }, border.color);
  const b = border ? s(border.width) : 0;
  roundRect(image, { x: s(x) + b, y: s(y) + b, w: s(w) - 2 * b, h: s(h) - 2 * b, r: Math.max(0, s(r) - b) }, fill);
  if (text) roundRect(image, { x: s(x + w / 4), y: s(y + h / 3), w: s(w / 2), h: s(h / 3) }, text);
};

const TEAL = [26, 129, 153];
const WHITE = [255, 255, 255];
const RED = [200, 40, 40];

/* ------------------------------------------------------------------ PNG */

test("a PNG written here reads back pixel for pixel, and a recorded simulator shot (RGB) reads with full alpha", () => {
  const image = blankPicture(7, 5, [10, 20, 30]);
  image.data.set([250, 1, 2, 128], (2 * 7 + 3) * 4);
  const back = decodePng(encodePng(image));
  assert.deepEqual({ w: back.w, h: back.h }, { w: 7, h: 5 });
  assert.deepEqual([...back.data], [...image.data]);

  const shot = decodePng(readFileSync(path.join(HERE, "fixtures", "device-records", "shot.png")));
  assert.deepEqual({ w: shot.w, h: shot.h }, { w: 6, h: 13 });
  assert.deepEqual([...shot.data.subarray(0, 4)], [20, 129, 153, 255]);
  for (let at = 3; at < shot.data.length; at += 4) assert.equal(shot.data[at], 255);
});

test("every PNG row filter reads back (none, sub, up, average, Paeth), and a 16-bit picture is refused with what it is", () => {
  const w = 4;
  const h = 5;
  const pixels = Array.from({ length: h }, (_, y) => Array.from({ length: w * 3 }, (_, x) => (x * 37 + y * 91 + 13) & 255));
  const raw = [];
  for (let y = 0; y < h; y += 1) {
    const filter = y;
    raw.push(filter);
    for (let x = 0; x < w * 3; x += 1) {
      const a = x >= 3 ? pixels[y][x - 3] : 0;
      const b = y > 0 ? pixels[y - 1][x] : 0;
      const c = x >= 3 && y > 0 ? pixels[y - 1][x - 3] : 0;
      const p = a + b - c;
      const paeth = Math.abs(p - a) <= Math.abs(p - b) && Math.abs(p - a) <= Math.abs(p - c) ? a : Math.abs(p - b) <= Math.abs(p - c) ? b : c;
      const predicted = [0, a, b, (a + b) >> 1, paeth][filter];
      raw.push((pixels[y][x] - predicted) & 255);
    }
  }
  const chunk = (type, body) => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(body.length, 0);
    head.write(type, 4, "latin1");
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(zlib.crc32(Buffer.concat([head.subarray(4), body])) >>> 0, 0);
    return Buffer.concat([head, body, crc]);
  };
  const header = (depth) => {
    const one = Buffer.alloc(13);
    one.writeUInt32BE(w, 0);
    one.writeUInt32BE(h, 4);
    one.set([depth, 2, 0, 0, 0], 8);
    return one;
  };
  const png = (depth) => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", header(depth)), chunk("IDAT", zlib.deflateSync(Buffer.from(raw))), chunk("IEND", Buffer.alloc(0))]);
  const read = decodePng(png(8));
  for (let y = 0; y < h; y += 1)
    for (let x = 0; x < w; x += 1) assert.deepEqual([...read.data.subarray((y * w + x) * 4, (y * w + x) * 4 + 3)], pixels[y].slice(x * 3, x * 3 + 3), `row ${y} (filter ${y}), pixel ${x}`);
  assert.throws(() => decodePng(png(16)), /16-bit color type 2 is not read here/);
  assert.throws(() => decodePng(Buffer.from("GIF89a")), /not a PNG/);
});

test("a picture that is not a PNG goes through sips; one sips cannot read is refused in words", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "device-look-test-"));
  try {
    const image = blankPicture(12, 8, TEAL);
    const pngFile = path.join(dir, "one.png");
    const tiffFile = path.join(dir, "one.tiff");
    (await import("node:fs")).writeFileSync(pngFile, encodePng(image));
    execFileSync("sips", ["-s", "format", "tiff", pngFile, "--out", tiffFile], { stdio: "ignore" });
    const back = await decodePicture(readFileSync(tiffFile));
    assert.deepEqual({ w: back.w, h: back.h }, { w: 12, h: 8 });
    assert.deepEqual([...back.data.subarray(0, 3)], TEAL);
    await assert.rejects(decodePicture(Buffer.from("not a picture at all")), /not a PNG and sips could not read it/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("crops stay inside the picture, a one-color picture is blank, and a part drawn with room around it is trimmed to itself", () => {
  const image = blankPicture(40, 30);
  roundRect(image, { x: 10, y: 6, w: 12, h: 9 }, RED);
  assert.deepEqual({ ...cropImage(image, { x: -5, y: 25, w: 20, h: 20 }), data: undefined }, { w: 15, h: 5, data: undefined });
  assert.equal(cropImage(image, { x: 50, y: 0, w: 5, h: 5 }), null);
  assert.equal(blankImage(cropImage(image, { x: 0, y: 0, w: 8, h: 30 })), true);
  assert.equal(blankImage(image), false);
  const trimmed = trimImage(image);
  assert.deepEqual({ w: trimmed.w, h: trimmed.h }, { w: 12, h: 9 });
});

/* ------------------------------------------------------------------ the look */

test("a bordered, rounded button's look: fill, words, border, corners and height in points, in the web look's form", () => {
  const scale = 3;
  const image = blankPicture(420, 180);
  button(image, scale, { x: 10, y: 10, w: 120, h: 44, r: 8, fill: TEAL, text: WHITE, border: { width: 1, color: RED } });
  const cut = cropImage(image, { x: 30, y: 30, w: 360, h: 132 });
  const look = pictureLook(cut, { scale });
  assert.deepEqual(look.fill, TEAL);
  assert.deepEqual(look.text, WHITE);
  assert.deepEqual(look.border, { width: 1, color: RED });
  assert.equal(look.radius, 8);
  assert.equal(look.height, 44);
  const text = lookString(look);
  assert.equal(text, "rgb(24, 128, 152)|rgb(255, 255, 255)|1px solid rgb(200, 40, 40)|8px|picture|44px||");
  assert.equal(text.split("|").length, 8, "eight fields, as elementLook writes");
  assert.equal(styleOf(text), "rgb(24, 128, 152)|rgb(255, 255, 255)|1px solid rgb(200, 40, 40)|8px", "copy-crops reads its style as it reads a web look's");
  assert.equal(isPictureLook(text), true);
  assert.equal(isPictureLook("rgb(0, 0, 0)|rgb(1, 1, 1)|0px solid rgb(0, 0, 0)|6px|14px 400|32px|0px 0px|"), false, "a computed look is not a picture's");
});

test("a pill with no border and no words: no border, no text, corners at half its height; square corners read 0", () => {
  const scale = 2;
  const image = blankPicture(200, 100);
  button(image, scale, { x: 10, y: 10, w: 60, h: 30, r: 15, fill: RED });
  const pill = pictureLook(cropImage(image, { x: 20, y: 20, w: 120, h: 60 }), { scale });
  assert.equal(pill.border, null);
  assert.equal(pill.text, null);
  assert.equal(pill.radius, 15, "never more than half the height");
  assert.equal(lookString(pill), "rgb(200, 40, 40)|none|0px none|15px|picture|30px||");

  const square = blankPicture(100, 60);
  button(square, scale, { x: 5, y: 5, w: 40, h: 20, fill: TEAL, text: WHITE });
  assert.equal(pictureLook(cropImage(square, { x: 10, y: 10, w: 80, h: 40 }), { scale }).radius, 0);
});

test("the same control in a slightly lossy picture reads as the same look; two heights 2 points apart are one part's", () => {
  const scale = 3;
  const one = blankPicture(400, 160);
  button(one, scale, { x: 0, y: 0, w: 120, h: 44, r: 8, fill: TEAL, text: WHITE });
  const lossy = { ...one, data: one.data.map((value, at) => (at % 4 === 3 ? value : Math.max(0, Math.min(255, value + ((at * 7) % 5) - 2)))) };
  const a = lookString(pictureLook(cropImage(one, { x: 0, y: 0, w: 360, h: 132 }), { scale }));
  const b = lookString(pictureLook(cropImage(lossy, { x: 0, y: 0, w: 360, h: 132 }), { scale }));
  assert.equal(b, a);
  assert.equal(samePartLook(a, a.replace("|44px|", "|46px|")), true);
  assert.equal(samePartLook(a, a.replace("|44px|", "|48px|")), false);
  assert.equal(samePartLook(a, a.replace("rgb(24, 128, 152)", "rgb(200, 40, 40)")), false);
});

/* ------------------------------------------------------------------ pictures alike */

test("pictures alike: the same bytes, or the same size with no pixel past the tolerance; a different picture stands alone", () => {
  const a = blankPicture(20, 20, TEAL);
  const b = blankPicture(20, 20, TEAL);
  b.data.set([36, 139, 163, 255], 40);
  const c = blankPicture(20, 20, RED);
  const d = blankPicture(20, 21, TEAL);
  assert.deepEqual(sameLookGroups({ pictures: [{ id: "a", bytes: encodePng(a) }, { id: "a2", bytes: encodePng(a) }, { id: "b", image: b }, { id: "c", image: c }, { id: "d", image: d }] }), [["a", "a2", "b"]]);
  assert.deepEqual(sameLookGroups({ pictures: [{ id: "a", image: a }, { id: "b", image: b }], tolerance: 10 }), [], "past a tighter tolerance");
});

/* ------------------------------------------------------------------ copies found by their pictures */

test("controls that look like none of their part's variants are copies, in picture pixels, by nothing known, with a picture look", () => {
  const scale = 3;
  const screen = blankPicture(400 * scale, 220 * scale);
  button(screen, scale, { x: 10, y: 10, w: 120, h: 44, r: 8, fill: TEAL, text: WHITE });
  button(screen, scale, { x: 10, y: 70, w: 120, h: 44, fill: RED, text: WHITE });
  button(screen, scale, { x: 10, y: 130, w: 200, h: 36, fill: [240, 240, 240], text: [20, 20, 20] });
  button(screen, scale, { x: 150, y: 10, w: 120, h: 44, fill: RED, text: WHITE });
  const partLook = lookString(pictureLook(cropImage(screen, { x: 30, y: 30, w: 360, h: 132 }), { scale }));
  const node = (id, role, box, extra = {}) => ({ id, tag: null, role, label: id, value: null, hint: null, box, actions: ["tap"], enabled: true, selected: false, focused: false, surface: null, ...extra });
  const tree = {
    route: "/",
    surfaces: [],
    nodes: [
      node("Pay", "button", { x: 10, y: 10, w: 120, h: 44 }),
      node("Delete", "button", { x: 10, y: 70, w: 120, h: 44 }),
      node("Search", "textbox", { x: 10, y: 130, w: 200, h: 36 }),
      node("mark", "button", { x: 150, y: 10, w: 120, h: 44 }, { tag: "canvas-cell:button/primary/default" }),
      node("Gone", "button", { x: 10, y: 180, w: 0, h: 0 }),
    ],
  };
  const copies = pictureCopies({ tree, image: screen, scale, parts: { button: [partLook] } });
  assert.deepEqual(Object.keys(copies), ["button"], "a job with no part to tell a copy from is passed over");
  assert.equal(copies.button.length, 1, "the part itself, the canvas's mark and a control of no size are not copies");
  const [copy] = copies.button;
  assert.deepEqual({ x: copy.x, y: copy.y, w: copy.w, h: copy.h, by: copy.by }, { x: 30, y: 210, w: 360, h: 132, by: null });
  assert.equal(copy.look, "rgb(200, 40, 40)|rgb(255, 255, 255)|0px none|0px|picture|44px||");
  assert.equal(isPictureLook(copy.look), true);
});
