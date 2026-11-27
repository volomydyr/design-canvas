/**
 * design-canvas — how a control looks in a phone or tablet picture, read from the pixels.
 *
 * On the web a part's look is its computed style (`elementLook` in drawn-parts.mjs). A phone app has no computed style to read,
 * so the look is taken from the picture itself: its height, its fill, its text color, its border and its corner radius. The look
 * is written in the web look's eight-field form, so every reader of looks (copy-crops.mjs `styleOf`, cleanup.mjs) works on both:
 *
 *   fill | text color | border | corner radius | "picture" | height | (padding) | (type)
 *
 * The fifth field, where the web writes the type size, says `picture`: a look read from pixels is less certain than a computed
 * style (two parts can share fill, text color, border, corners and height and still differ in their type), so a reader can tell
 * the two apart (`isPictureLook`) and mark what it concludes from one as lower confidence. Colors are rounded to steps of 8, so a
 * lossy picture of the same control reads as the same look.
 *
 * Everything runs in Node, with no browser and no image package: PNG is decoded and encoded here (`decodePng`, `encodePng`,
 * the formats simctl and adb write), any other picture is turned into a PNG by macOS's `sips` first (`decodePicture`), and two
 * pictures are compared with the change report's own `compareRgba` at its own tolerance (`sameLookGroups`).
 *
 *   decodePng(bytes) / encodePng(image) / decodePicture(bytes) / cropImage(image, box) / blankImage(image) / trimImage(image)
 *   pictureLook(image, { scale })      -> { fill, text, border, radius, height }       radius and height in points
 *   lookString(look) / isPictureLook(text) / samePartLook(a, b)
 *   sameLookGroups({ pictures })       -> [[id, ...]]                                  pictures that match, more than one each
 *   pictureCopies({ tree, image, scale, parts })  -> { [job]: [{ x, y, w, h, by, look }] }
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import zlib from "node:zlib";

import { hiddenWhy } from "./drivers/tree.mjs";
import { compareRgba, pictureHash, PIXEL_TOLERANCE } from "./visual-delta.mjs";

/* ------------------------------------------------------------------ PNG */

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
/** Bytes per pixel for each PNG color type at 8 bits: gray, RGB, palette, gray and alpha, RGBA. */
const CHANNELS = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };

/** Whether the bytes are a PNG. */
export const isPng = (bytes) => Boolean(bytes) && bytes.length >= 8 && SIGNATURE.equals(Buffer.from(bytes.subarray(0, 8)));

const paeth = (a, b, c) => {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
};

/**
 * A PNG as `{ w, h, data }`, `data` RGBA bytes row by row. Reads 8-bit gray, RGB, palette, gray with alpha and RGBA pictures, not
 * interlaced: what simctl, adb and every browser write. Anything else is refused with what it is.
 */
export function decodePng(bytes) {
  const buffer = Buffer.from(bytes);
  if (!isPng(buffer)) throw new Error("the picture is not a PNG");
  let header = null;
  let palette = null;
  let alphas = null;
  const parts = [];
  for (let at = 8; at + 8 <= buffer.length; ) {
    const length = buffer.readUInt32BE(at);
    const type = buffer.toString("latin1", at + 4, at + 8);
    const body = buffer.subarray(at + 8, at + 8 + length);
    if (type === "IHDR") header = { w: body.readUInt32BE(0), h: body.readUInt32BE(4), depth: body[8], color: body[9], interlace: body[12] };
    else if (type === "PLTE") palette = body;
    else if (type === "tRNS") alphas = body;
    else if (type === "IDAT") parts.push(body);
    else if (type === "IEND") break;
    at += 12 + length;
  }
  if (!header) throw new Error("the PNG has no header");
  const channels = CHANNELS[header.color];
  if (!channels || header.depth !== 8 || header.interlace !== 0)
    throw new Error(`a PNG of ${header.depth}-bit color type ${header.color}${header.interlace ? ", interlaced," : ""} is not read here: only 8-bit pictures that are not interlaced`);
  if (header.color === 3 && !palette) throw new Error("the palette PNG has no palette");
  const { w, h } = header;
  const raw = zlib.inflateSync(Buffer.concat(parts));
  const stride = w * channels;
  if (raw.length < h * (stride + 1)) throw new Error("the PNG's pixels are cut short");
  const data = new Uint8Array(w * h * 4);
  let previous = new Uint8Array(stride);
  for (let y = 0; y < h; y += 1) {
    const filter = raw[y * (stride + 1)];
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    const row = new Uint8Array(stride);
    for (let x = 0; x < stride; x += 1) {
      const a = x >= channels ? row[x - channels] : 0;
      const b = previous[x];
      const c = x >= channels ? previous[x - channels] : 0;
      let value = line[x];
      if (filter === 1) value += a;
      else if (filter === 2) value += b;
      else if (filter === 3) value += (a + b) >> 1;
      else if (filter === 4) value += paeth(a, b, c);
      else if (filter !== 0) throw new Error(`the PNG has an unknown row filter ${filter}`);
      row[x] = value & 255;
    }
    for (let x = 0; x < w; x += 1) {
      const out = (y * w + x) * 4;
      const at = x * channels;
      if (header.color === 6) data.set(row.subarray(at, at + 4), out);
      else if (header.color === 2) data.set([row[at], row[at + 1], row[at + 2], 255], out);
      else if (header.color === 0) data.set([row[at], row[at], row[at], 255], out);
      else if (header.color === 4) data.set([row[at], row[at], row[at], row[at + 1]], out);
      else {
        const index = row[at];
        data.set([palette[index * 3], palette[index * 3 + 1], palette[index * 3 + 2], alphas && index < alphas.length ? alphas[index] : 255], out);
      }
    }
    previous = row;
  }
  return { w, h, data };
}

const chunk = (type, body) => {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(body.length, 0);
  head.write(type, 4, "latin1");
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(zlib.crc32(Buffer.concat([head.subarray(4), body])) >>> 0, 0);
  return Buffer.concat([head, body, crc]);
};

/** An `{ w, h, data }` RGBA picture as PNG bytes. */
export function encodePng({ w, h, data }) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(w, 0);
  header.writeUInt32BE(h, 4);
  header.set([8, 6, 0, 0, 0], 8);
  const raw = Buffer.alloc(h * (w * 4 + 1));
  for (let y = 0; y < h; y += 1) raw.set(data.subarray(y * w * 4, (y + 1) * w * 4), y * (w * 4 + 1) + 1);
  return Buffer.concat([SIGNATURE, chunk("IHDR", header), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

const run = (file, args) => new Promise((done) => execFile(file, args, { timeout: 60_000 }, (error, _out, stderr) => done({ ok: !error, why: String(stderr || error?.message || "").trim() })));

/**
 * Any picture as `{ w, h, data }`: a PNG here, anything else (a canvas's WebP) through macOS's `sips` into a PNG in a scratch
 * folder, which is removed after.
 */
export async function decodePicture(bytes) {
  if (isPng(bytes)) return decodePng(bytes);
  const dir = mkdtempSync(path.join(tmpdir(), "canvas-look-"));
  try {
    const from = path.join(dir, "picture");
    const to = path.join(dir, "picture.png");
    writeFileSync(from, bytes);
    const made = await run("sips", ["-s", "format", "png", from, "--out", to]);
    if (!made.ok) throw new Error(`the picture is not a PNG and sips could not read it${made.why ? ` (${made.why.split("\n").pop()})` : ""}`);
    return decodePng(readFileSync(to));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** The part of a picture inside a box in its pixels (rounded to whole pixels, kept inside the picture); null when nothing is left. */
export function cropImage(image, box) {
  const x0 = Math.max(0, Math.round(box.x));
  const y0 = Math.max(0, Math.round(box.y));
  const x1 = Math.min(image.w, Math.round(box.x + box.w));
  const y1 = Math.min(image.h, Math.round(box.y + box.h));
  if (x1 - x0 < 1 || y1 - y0 < 1) return null;
  const w = x1 - x0;
  const h = y1 - y0;
  const data = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y += 1) data.set(image.data.subarray(((y0 + y) * image.w + x0) * 4, ((y0 + y) * image.w + x1) * 4), y * w * 4);
  return { w, h, data };
}

/** Whether every pixel of a picture is one color: a cell that drew nothing. */
export function blankImage(image) {
  const { data } = image;
  for (let at = 4; at < data.length; at += 4) if (data[at] !== data[0] || data[at + 1] !== data[1] || data[at + 2] !== data[2] || data[at + 3] !== data[3]) return false;
  return true;
}

/** Whether two pictures are the same pixels. */
export const sameImage = (a, b) => Boolean(a && b) && a.w === b.w && a.h === b.h && Buffer.from(a.data).equals(Buffer.from(b.data));

/* ------------------------------------------------------------------ the look */

/** How far two colors are, summed over red, green and blue. */
const distance = (a, b) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]);
/** Colors closer than this are one color with its edge smoothed. */
const NEAR = 48;
/** Words stand out from their fill by at least this much. */
const TEXT_APART = 96;
/** A color rounded to steps of 8, so a lossy copy of a picture reads the same. */
const round8 = (value) => Math.min(255, Math.round(value / 8) * 8);
const pixel = (image, x, y) => {
  const at = (y * image.w + x) * 4;
  return [image.data[at], image.data[at + 1], image.data[at + 2]];
};
const rgb = (color) => `rgb(${color.map(round8).join(", ")})`;
/** The most common color among some pixels, by their rounded values, as the exact color first seen of that rounded value. */
function commonColor(colors) {
  const counts = new Map();
  for (const color of colors) {
    const key = color.map(round8).join(",");
    const had = counts.get(key);
    if (had) had.n += 1;
    else counts.set(key, { n: 1, color });
  }
  return [...counts.values()].sort((a, b) => b.n - a.n)[0]?.color ?? null;
}

/**
 * The part of a picture that is not its ground: everything that differs from the top left pixel, as a box. A part drawn alone
 * with room around it (a Flutter `toImage`) is read at its own size.
 */
export function trimImage(image) {
  const ground = pixel(image, 0, 0);
  let x0 = image.w;
  let y0 = image.h;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < image.h; y += 1)
    for (let x = 0; x < image.w; x += 1)
      if (distance(pixel(image, x, y), ground) > NEAR) {
        x0 = Math.min(x0, x);
        y0 = Math.min(y0, y);
        x1 = Math.max(x1, x);
        y1 = Math.max(y1, y);
      }
  return x1 < 0 ? image : cropImage(image, { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 });
}

/**
 * How a control looks, from a picture cut exactly to its box: `{ fill, text, border, radius, height }`. `fill` is the most common
 * color inside it (away from its edges), `text` the most common color that stands well apart from the fill (null with no words or
 * icon), `border` `{ width, color }` when all four sides are drawn in a color other than the fill (else null), `radius` read on the
 * diagonal of each corner from the ground the corner shows, and `height`. Sizes are in points (pixels over `scale`), the radius
 * and the height rounded to even points, the radius never more than half the height.
 */
export function pictureLook(image, { scale = 1 } = {}) {
  const { w, h } = image;
  const inset = Math.max(1, Math.round(Math.min(w, h) * 0.2));
  const inside = [];
  for (let y = inset; y < h - inset; y += 1) for (let x = inset; x < w - inset; x += 1) inside.push(pixel(image, x, y));
  const fill = commonColor(inside.length > 0 ? inside : [pixel(image, Math.floor(w / 2), Math.floor(h / 2))]);
  const apart = inside.filter((one) => distance(one, fill) > TEXT_APART);
  const text = apart.length >= Math.max(4, inside.length * 0.005) ? commonColor(apart) : null;

  /* A border: the second pixel in from the middle of each side, in one color that is not the fill, on all four sides. */
  const sides = [
    (at) => pixel(image, Math.floor(w / 2), at),
    (at) => pixel(image, Math.floor(w / 2), h - 1 - at),
    (at) => pixel(image, at, Math.floor(h / 2)),
    (at) => pixel(image, w - 1 - at, Math.floor(h / 2)),
  ];
  const reach = Math.floor(Math.min(w, h) / 2);
  const edges = sides.map((side) => {
    const color = side(Math.min(1, reach - 1));
    if (distance(color, fill) <= NEAR) return null;
    let width = 1;
    for (let at = 1; at < reach && distance(side(at), color) <= NEAR; at += 1) width = at + 1;
    return { color, width };
  });
  const border =
    edges.every(Boolean) && edges.every((one) => distance(one.color, edges[0].color) <= NEAR)
      ? { width: Math.max(1, Math.round(Math.min(...edges.map((one) => one.width)) / scale)), color: commonColor(edges.map((one) => one.color)) }
      : null;

  /* The corners: the ground a rounded corner leaves shows in its corner pixel; on the diagonal the shape starts at r(1 - 1/√2). */
  const corners = [
    [0, 0, 1, 1],
    [w - 1, 0, -1, 1],
    [0, h - 1, 1, -1],
    [w - 1, h - 1, -1, -1],
  ].map(([x, y, dx, dy]) => {
    const ground = pixel(image, x, y);
    if (distance(ground, fill) <= NEAR || (border && distance(ground, border.color) <= NEAR)) return 0;
    for (let at = 1; at < reach; at += 1) if (distance(pixel(image, x + dx * at, y + dy * at), ground) > NEAR) return at / (1 - Math.SQRT1_2);
    return reach / (1 - Math.SQRT1_2);
  });
  const sorted = corners.sort((a, b) => a - b);
  const across = (sorted[1] + sorted[2]) / 2 / scale;
  const height = Math.round(h / scale / 2) * 2;
  const radius = Math.min(Math.round(across / 2) * 2, Math.round(h / scale / 2));
  return { fill, text, border, radius, height };
}

/** A look in the web look's eight-field form (see the header). */
export function lookString(look) {
  const border = look.border ? `${look.border.width}px solid ${rgb(look.border.color)}` : "0px none";
  return [rgb(look.fill), look.text ? rgb(look.text) : "none", border, `${look.radius}px`, "picture", `${look.height}px`, "", ""].join("|");
}

/** Whether a look was read from a picture rather than from computed style. */
export const isPictureLook = (text) => String(text ?? "").split("|")[4] === "picture";

/** The look's style: fill, text color, border and corners, as copy-crops.mjs `styleOf` reads it. */
const styleOf = (look) => String(look ?? "").split("|").slice(0, 4).join("|");
const heightOf = (look) => Number.parseFloat(String(look ?? "").split("|")[5]) || 0;

/** Two looks of one part: the same style, and heights within 2 points. */
export const samePartLook = (a, b) => Boolean(a && b) && styleOf(a) === styleOf(b) && Math.abs(heightOf(a) - heightOf(b)) <= 2;

/* ------------------------------------------------------------------ pictures alike */

/**
 * Pictures that look the same, as visual-delta.mjs `sameLookGroups` judges frames, decoded and compared in Node: the same bytes
 * are one picture, and two of one size whose pixels differ nowhere by more than `tolerance` (the change report's own) are alike.
 * `pictures` is `[{ id, bytes }]` (PNG) or `[{ id, image }]`. Returns the groups of ids that look alike, each of two or more.
 */
export function sameLookGroups({ pictures, tolerance = PIXEL_TOLERANCE }) {
  const byHash = new Map();
  const images = new Map();
  for (const one of pictures) {
    const image = one.image ?? decodePng(one.bytes);
    const hash = one.bytes ? pictureHash(Buffer.from(one.bytes)) : pictureHash(Buffer.from(image.data));
    if (!byHash.has(hash)) images.set(hash, image);
    byHash.set(hash, [...(byHash.get(hash) ?? []), one.id]);
  }
  const hashes = [...byHash.keys()];
  const root = hashes.map((_, at) => at);
  const find = (at) => (root[at] === at ? at : (root[at] = find(root[at])));
  for (let a = 0; a < hashes.length; a += 1)
    for (let b = a + 1; b < hashes.length; b += 1) {
      const one = images.get(hashes[a]);
      const two = images.get(hashes[b]);
      if (one.w !== two.w || one.h !== two.h) continue;
      if (compareRgba(one.data, two.data, one.w, one.h, [], tolerance).changed === 0) root[find(b)] = find(a);
    }
  const joined = new Map();
  hashes.forEach((hash, at) => joined.set(find(at), [...(joined.get(find(at)) ?? []), ...byHash.get(hash)]));
  return [...joined.values()].filter((ids) => ids.length > 1);
}

/* ------------------------------------------------------------------ copies found by their pictures */

/** The job of a control by its role in a device tree, as drawn-parts.mjs names the jobs of raw elements. */
export const ROLE_JOBS = { button: "button", textbox: "text field", searchbox: "text field", switch: "toggle", checkbox: "toggle", radio: "toggle", combobox: "select" };
/** Copies kept per job on one picture, as drawn-parts.mjs keeps boxes per shot. */
export const COPIES_PER_SHOT = 24;

/**
 * The controls on one picture that do a part's job and look like none of its variants: the Cleanup tab's copies, read from a
 * device tree and its picture when the app cannot say which part drew what. `parts` is each job's shared part's looks at rest
 * (`{ [job]: [look] }`, from the Design System's Default cells); a job with none is passed over, since without a part there is
 * nothing to tell a copy from. A control whose look is one of its part's (`samePartLook`) is taken for the part. Boxes are in
 * picture pixels (points times `scale`), `by` is null (nothing says what drew it) and `look` is a picture look, which is what
 * marks the copy as lower confidence. The canvas's own marks are never controls.
 */
export function pictureCopies({ tree, image, scale = 1, parts = {} }) {
  const copies = {};
  for (const node of tree?.nodes ?? []) {
    const job = ROLE_JOBS[node.role];
    const looks = (parts[job] ?? []).filter(Boolean);
    if (!job || looks.length === 0 || String(node.tag ?? "").startsWith("canvas-") || hiddenWhy(tree, node)) continue;
    const box = { x: node.box.x * scale, y: node.box.y * scale, w: node.box.w * scale, h: node.box.h * scale };
    const cut = cropImage(image, box);
    if (!cut || cut.w < 2 || cut.h < 2) continue;
    const look = lookString(pictureLook(cut, { scale }));
    if (looks.some((one) => samePartLook(one, look))) continue;
    const list = (copies[job] ??= []);
    if (list.length < COPIES_PER_SHOT) list.push({ x: Math.round(box.x), y: Math.round(box.y), w: Math.round(box.w), h: Math.round(box.h), by: null, look });
  }
  /* Only single controls: never a box cut off by the picture's edge, a whole screen, or one holding other controls (a row). */
  const all = Object.values(copies).flat();
  for (const [job, list] of Object.entries(copies)) {
    copies[job] = list.filter((one) => !notOneControl(one, all, image));
    if (copies[job].length === 0) delete copies[job];
  }
  return copies;
}

/* ------------------------------------------------------------------ a copy is a copy */

/**
 * Whether a cut picture holds nothing: all but a sliver of its pixels are one color, the color of the screen round it (`ground`,
 * when known): a blank row, a white gap. Such a cut is never a control, so never a copy and never a tile. A flat box of a color
 * of its own on its screen (a solid swatch) is something, and is judged as a control.
 */
export function blankPicture(image, ground = null) {
  if (!image || image.w < 2 || image.h < 2) return true;
  const all = [];
  for (let y = 0; y < image.h; y += 1) for (let x = 0; x < image.w; x += 1) all.push(pixel(image, x, y));
  const fill = commonColor(all);
  const apart = all.filter((one) => distance(one, fill) > NEAR).length;
  if (apart >= Math.max(4, all.length * 0.01)) return false;
  return !ground || distance(fill, ground) <= NEAR;
}

/** The most common color just outside a box on a picture (a ring two pixels wide), or null when the box fills the picture. */
export function groundAround(image, box) {
  const ring = [];
  for (let x = box.x - 2; x < box.x + box.w + 2; x += 1)
    for (const y of [box.y - 2, box.y - 1, box.y + box.h, box.y + box.h + 1]) if (x >= 0 && y >= 0 && x < image.w && y < image.h) ring.push(pixel(image, x, y));
  for (let y = box.y; y < box.y + box.h; y += 1)
    for (const x of [box.x - 2, box.x - 1, box.x + box.w, box.x + box.w + 1]) if (x >= 0 && y >= 0 && x < image.w && y < image.h) ring.push(pixel(image, x, y));
  return ring.length > 0 ? commonColor(ring) : null;
}

/** Where a picture's marks sit: the share of pixels standing apart from its fill in each cell of an n by n grid. */
function inkGrid(image, fill, n = 6) {
  const cells = new Array(n * n).fill(0);
  const counts = new Array(n * n).fill(0);
  for (let y = 0; y < image.h; y += 1)
    for (let x = 0; x < image.w; x += 1) {
      const at = Math.min(n - 1, Math.floor((y / image.h) * n)) * n + Math.min(n - 1, Math.floor((x / image.w) * n));
      counts[at] += 1;
      if (distance(pixel(image, x, y), fill) > NEAR) cells[at] += 1;
    }
  return cells.map((one, at) => (counts[at] ? one / counts[at] : 0));
}

/** How near two sizes in points must be to be one control: within a quarter of the part's own size, and never under 6 points. */
export const sameControlSize = (copy, part) =>
  Math.abs(copy.w - part.w) <= Math.max(6, part.w * 0.25) && Math.abs(copy.h - part.h) <= Math.max(6, part.h * 0.25);

/**
 * Whether a control cut from a screen is drawn like a part, comparing the two pictures, each cut exactly to its control and read
 * at its own scale: one size (`sameControlSize`), one fill, corners of about one roundness, and its marks (icon, words) laid out
 * in the same places (an icon in the middle is not a label along the bottom, nor a line of words). Returns the reasons it fails,
 * empty when it is a copy of the part.
 */
export function unlikePart(copy, part, { copyScale = 1, partScale = 1 } = {}) {
  const why = [];
  const copySize = { w: copy.w / copyScale, h: copy.h / copyScale };
  const partSize = { w: part.w / partScale, h: part.h / partScale };
  if (!sameControlSize(copySize, partSize)) why.push(`its size (${Math.round(copySize.w)} by ${Math.round(copySize.h)}) is not the part's (${Math.round(partSize.w)} by ${Math.round(partSize.h)})`);
  const a = pictureLook(copy, { scale: copyScale });
  const b = pictureLook(part, { scale: partScale });
  if (distance(a.fill, b.fill) > NEAR * 2) why.push("its fill is another color");
  if (Math.abs(a.radius - b.radius) > Math.max(4, partSize.h * 0.2)) why.push("its corners are another shape");
  const inkA = inkGrid(copy, a.fill);
  const inkB = inkGrid(part, b.fill);
  /* Where the marks sit, as shares of all the marks: half the summed difference, 0 for one layout and 1 for none in common. */
  const share = (grid) => {
    const total = grid.reduce((sum, one) => sum + one, 0);
    return grid.map((one) => (total > 0 ? one / total : 0));
  };
  const [shareA, shareB] = [share(inkA), share(inkB)];
  const apart = shareA.reduce((sum, one, at) => sum + Math.abs(one - shareB[at]), 0) / 2;
  if (apart > INK_APART) why.push("its icon or words sit elsewhere");
  return why;
}
/** Marks laid out alike share all but this much of where they sit (`unlikePart`). */
export const INK_APART = 0.35;

/**
 * Why a box is not one control on its screen, or null when it is: a box cut off by the picture's edge (only part of a control
 * shows, a lone letter), or a box that holds another candidate box (a row, a list, a whole screen, a tab bar holding its items).
 * `others` are the other candidate boxes on the same picture, `bounds` the picture's size, all in one unit.
 */
export function notOneControl(box, others, bounds) {
  if (box.x < -1 || box.y < -1 || box.x + box.w > bounds.w + 1 || box.y + box.h > bounds.h + 1) return "it is cut off by the edge of its screen";
  if (box.w >= bounds.w * 0.9 && box.h >= bounds.h * 0.5) return "it is a whole screen";
  const inside = (one) => one !== box && one.w * one.h < box.w * box.h && one.x >= box.x - 1 && one.y >= box.y - 1 && one.x + one.w <= box.x + box.w + 1 && one.y + one.h <= box.y + box.h + 1;
  if (others.some(inside)) return "it holds other controls";
  return null;
}

/* ------------------------------------------------------------------ a picture that shows no content */

/** A pixel is ink when it stands this far (summed over red, green and blue) from the picture's ground. */
const INK = 48;
/** A run of ink this share of the picture's width (or height) long is a ruled line: an axis, a gridline, a divider. */
const LINE_LONG = 0.5;
/** A ruled line is at most this many pixels thick (a 1 to 2 point rule at 2x, with its smoothed edge); thicker is a shape. */
const LINE_THIN = 6;
/** Inside the lines, less ink than this share of the area is an empty plot. */
const INSIDE_EMPTY = 0.002;
/** Ink no farther from the ground than this is faint: a placeholder dot, a skeleton cell, never words. */
const FAINT = 120;
/** At least this many marks of one size make a repetition. */
const MARKS_REPEATED = 12;
/** The faint repeated marks are at least this share of all ink outside the lines when they are what the picture shows. */
const MARKS_SHARE = 0.7;

/** Rows (or columns) that hold a long ink run, grouped into thin bands: `[{ from, to }]`. Thick groups are shapes, not lines. */
function ruledBands(ink, w, h, across) {
  const [outer, inner] = across ? [h, w] : [w, h];
  const long = [];
  for (let a = 0; a < outer; a += 1) {
    let run = 0;
    let best = 0;
    for (let b = 0; b < inner; b += 1) {
      const at = across ? a * w + b : b * w + a;
      run = ink[at] ? run + 1 : 0;
      if (run > best) best = run;
    }
    long.push(best >= inner * LINE_LONG);
  }
  const bands = [];
  for (let a = 0; a < outer; a += 1) {
    if (!long[a]) continue;
    let to = a;
    while (to + 1 < outer && long[to + 1]) to += 1;
    if (to - a + 1 <= LINE_THIN) bands.push({ from: a, to });
    a = to;
  }
  return bands;
}

/** Connected groups of marked pixels (4-neighbors), as their pixel counts. */
function markSizes(mask, w, h) {
  const seen = new Uint8Array(mask.length);
  const sizes = [];
  const stack = [];
  for (let start = 0; start < mask.length; start += 1) {
    if (!mask[start] || seen[start]) continue;
    let n = 0;
    seen[start] = 1;
    stack.push(start);
    while (stack.length) {
      const at = stack.pop();
      n += 1;
      const x = at % w;
      for (const next of [at - w, at + w, x > 0 ? at - 1 : -1, x < w - 1 ? at + 1 : -1]) {
        if (next >= 0 && next < mask.length && mask[next] && !seen[next]) {
          seen[next] = 1;
          stack.push(next);
        }
      }
    }
    sizes.push(n);
  }
  return sizes;
}

/**
 * Why a cell's picture shows no content, or null when it does. Judged on the pixels against the picture's most common color (its
 * ground), so it holds for any part on any platform:
 *  - nothing: (almost) no pixel stands apart from the ground;
 *  - lines: what is drawn is ruled lines (axes, gridlines, a divider) with nothing inside them; a plain box (two rules each way,
 *    a field's outline) is a control and is kept;
 *  - marks: what is drawn is mostly one faint mark repeated at one size (a grid of placeholder dots).
 * A bar or line chart, a button with a short label, a badge or an icon has ink of its own off the rules and is kept.
 */
export function emptyPictureReason(image) {
  if (!image || image.w < 2 || image.h < 2) return "nothing";
  const { w, h, data } = image;
  const all = [];
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) all.push(pixel(image, x, y));
  const ground = commonColor(all);
  const ink = new Uint8Array(w * h);
  let inked = 0;
  for (let at = 0; at < w * h; at += 1) {
    if (distance(all[at], ground) > INK) {
      ink[at] = 1;
      inked += 1;
    }
  }
  if (inked < Math.max(24, w * h * 0.0002)) return "nothing";
  const rows = ruledBands(ink, w, h, true);
  const columns = ruledBands(ink, w, h, false);
  /* Ink off the rules: a rule's pixels, and its smoothed edge one pixel round, are taken out. */
  const free = Uint8Array.from(ink);
  for (const { from, to } of rows) for (let y = Math.max(0, from - 1); y <= Math.min(h - 1, to + 1); y += 1) free.fill(0, y * w, (y + 1) * w);
  for (const { from, to } of columns) for (let y = 0; y < h; y += 1) for (let x = Math.max(0, from - 1); x <= Math.min(w - 1, to + 1); x += 1) free[y * w + x] = 0;
  const box = rows.length === 2 && columns.length === 2;
  if ((rows.length || columns.length) && !box) {
    /* The plot: inside the outermost rules (a single rule leaves the whole picture), ticks one band in from each rule left out. */
    const edge = LINE_THIN + 2;
    const top = rows.length > 1 ? rows[0].to + edge : 0;
    const bottom = rows.length > 1 ? rows.at(-1).from - edge : h - 1;
    const left = columns.length > 1 ? columns[0].to + edge : columns.length ? columns[0].to + edge : 0;
    const right = columns.length > 1 ? columns.at(-1).from - edge : w - 1;
    let inside = 0;
    let area = 0;
    for (let y = Math.max(0, top); y <= Math.min(h - 1, bottom); y += 1) {
      for (let x = Math.max(0, left); x <= Math.min(w - 1, right); x += 1) {
        area += 1;
        inside += free[y * w + x];
      }
    }
    const lone = rows.length + columns.length === 1;
    if (area > 0 && inside < area * INSIDE_EMPTY && (!lone || inside < Math.max(24, w * h * 0.0002))) return "lines";
  }
  /* One faint mark repeated: the faint free ink, grouped into marks of one size, is most of what is drawn. */
  const faint = new Uint8Array(w * h);
  let freeInk = 0;
  let faintInk = 0;
  for (let at = 0; at < w * h; at += 1) {
    if (!free[at]) continue;
    freeInk += 1;
    if (distance(all[at], ground) <= FAINT) {
      faint[at] = 1;
      faintInk += 1;
    }
  }
  if (freeInk && faintInk >= freeInk * MARKS_SHARE) {
    const sizes = markSizes(faint, w, h).filter((n) => n >= 4).sort((a, b) => a - b);
    if (sizes.length >= MARKS_REPEATED) {
      const median = sizes[Math.floor(sizes.length / 2)];
      /* Letters differ in size; placeholder dots are one size. */
      const alike = sizes.filter((n) => n >= median * 0.75 && n <= median * 1.33);
      if (alike.length >= sizes.length * 0.9 && alike.reduce((sum, n) => sum + n, 0) >= faintInk * 0.8) return "marks";
    }
  }
  return null;
}
