/**
 * design-canvas core: the reference pictures each exploration frame was built from, as the round declares them
 * (`CanvasScreen.references`), read from the question map's plan.
 *
 * Which pictures sit above which frame: a direction's page pattern names the reference screens that page's structure is taken
 * from (`directions.json`, `pages.<page>.pattern.from`); without one, the references marked for that page (`page` or `pages`),
 * else every reference of the plan entry, which names its option and the pictures it follows (`references: [{ ref, of, takes }]`,
 * `ref` a path inside `design-canvas/evidence/<slug>/`). Each option's first frame on each page gets them with their pixel size,
 * so the canvas draws them above the frame at their true size. A picture that is not kept, or whose size cannot be read, is left
 * out and named in `skipped` with its reason. The name drawn above each one says only which screen it is (`screenName`): the
 * product is dropped when the option's direction or frame already names it.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

/** A PNG, JPEG or WebP picture's pixel size from its bytes, or null. */
export function pictureSize(bytes) {
  if (!bytes || bytes.length < 30) return null;
  const ascii = (from, to) => String.fromCharCode(...bytes.subarray(from, to));
  if (ascii(1, 4) === "PNG" && ascii(12, 16) === "IHDR") return { w: bytes.readUInt32BE(16), h: bytes.readUInt32BE(20) };
  if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") {
    const kind = ascii(12, 16);
    if (kind === "VP8X") return { w: 1 + bytes.readUIntLE(24, 3), h: 1 + bytes.readUIntLE(27, 3) };
    if (kind === "VP8 ") return { w: bytes.readUInt16LE(26) & 0x3fff, h: bytes.readUInt16LE(28) & 0x3fff };
    if (kind === "VP8L") {
      const bits = bytes.readUInt32LE(21);
      return { w: (bits & 0x3fff) + 1, h: ((bits >> 14) & 0x3fff) + 1 };
    }
    return null;
  }
  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    let at = 2;
    while (at + 9 < bytes.length) {
      if (bytes[at] !== 0xff) return null;
      const marker = bytes[at + 1];
      const length = bytes.readUInt16BE(at + 2);
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker))
        return { w: bytes.readUInt16BE(at + 7), h: bytes.readUInt16BE(at + 5) };
      at += 2 + length;
    }
  }
  return null;
}

/** A whole word or phrase inside a longer text, ignoring case. */
const names = (text, word) => new RegExp(`(^|[^\\p{L}\\p{N}])${word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[^\\p{L}\\p{N}])`, "iu").test(text);

/**
 * The name above a reference picture: which screen it is ("Home", "Savings rate"). A plan names a reference as "<product>,
 * <screen>"; the product is dropped when one of `context` (the option's direction and frame names) already says it, and a leading
 * possessive ("its home") goes with it. A name with nothing left after that is kept as written.
 */
export function screenName(of, context = []) {
  const whole = typeof of === "string" ? of.trim() : "";
  const comma = whole.indexOf(",");
  let rest = whole;
  if (comma > 0) {
    const product = whole.slice(0, comma).trim();
    const said = context.filter((one) => typeof one === "string" && one.trim()).some((one) => names(one, product));
    if (said) rest = whole.slice(comma + 1).trim();
  }
  rest = rest.replace(/^(?:its|their)\s+/i, "").trim();
  if (!rest) return whole;
  return rest.charAt(0).toUpperCase() + rest.slice(1);
}

/**
 * Each exploration frame's reference pictures, written onto the frames in place. `frameOf` maps a frame id to its question,
 * option and state (`roundFrames`); only the first frame of an option on a page carries them. Returns the pictures left out.
 */
export function attachReferences({ map, explorations, frameOf, evidenceDir, directions = [] }) {
  const skipped = [];
  const planOf = (question, option) =>
    (map.questions ?? []).find((one) => one.id === question)?.plan?.find((entry) => entry?.option === option);
  const listOf = (value) => (Array.isArray(value) ? value : value === undefined ? [] : [value]).filter((one) => typeof one === "string" && one.trim()).map((one) => one.trim());
  const refOf = (one) => (typeof one?.ref === "string" ? one.ref.trim() : "");
  /* The references above one option's frame on one page, in the order the pattern or the plan names them. */
  const chosen = (question, option) => {
    const direction = (Array.isArray(directions) ? directions : []).find((one) => one?.id === option);
    const kept = [
      ...(Array.isArray(direction?.references) ? direction.references : []),
      ...(Array.isArray(planOf(question, option)?.references) ? planOf(question, option).references : []),
    ].filter((one) => refOf(one));
    const from = listOf(direction?.pages?.[question]?.pattern?.from);
    if (from.length) return from.map((name) => kept.find((one) => refOf(one) === name) ?? { ref: name, of: "" });
    const plan = Array.isArray(planOf(question, option)?.references) ? planOf(question, option).references : [];
    const marked = plan.filter((one) => listOf(one?.page).concat(listOf(one?.pages)).includes(question));
    return marked.length ? marked : plan;
  };
  const done = new Set();
  const sizes = new Map();
  const sizeOf = (ref) => {
    if (sizes.has(ref)) return sizes.get(ref);
    const inside = path.normalize(ref);
    let size = null;
    let reason = "";
    if (path.isAbsolute(inside) || inside.split(path.sep).includes("..")) reason = "is not inside the evidence folder";
    else if (!existsSync(path.join(evidenceDir, inside))) reason = "is not kept in the evidence folder";
    else {
      size = pictureSize(readFileSync(path.join(evidenceDir, inside)));
      if (!size || !(size.w > 0 && size.h > 0)) reason = "is not a PNG, JPEG or WebP picture";
    }
    const found = size && !reason ? size : { reason };
    sizes.set(ref, found);
    return found;
  };
  for (const exploration of explorations)
    for (const screen of exploration.screens) {
      const at = frameOf.get(screen.id);
      if (!at || screen.context) continue;
      const key = `${at.question}/${at.option}`;
      if (done.has(key)) continue;
      done.add(key);
      const references = [];
      /* What already names the option's product on the canvas: its direction and its frame. */
      const direction = (Array.isArray(directions) ? directions : []).find((one) => one?.id === at.option);
      const plan = planOf(at.question, at.option);
      const context = [direction?.app, direction?.label, direction?.name, direction?.title, plan?.app, plan?.label, screen.label];
      for (const one of chosen(at.question, at.option)) {
        const ref = refOf(one);
        const of = typeof one?.of === "string" ? one.of.trim() : "";
        if (!ref) continue;
        if (!of) {
          skipped.push(`${key}: ${ref} names no product and screen ("of")`);
          continue;
        }
        const size = sizeOf(ref);
        if (size.reason) {
          skipped.push(`${key}: ${ref} ${size.reason}`);
          continue;
        }
        if (!references.some((kept) => kept.file === ref)) references.push({ file: ref, w: size.w, h: size.h, of: screenName(of, context) });
      }
      if (references.length) screen.references = references;
    }
  return { skipped };
}
