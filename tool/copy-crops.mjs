/**
 * The hand-drawn copies, grouped and cut out: what the setup cleanup shows for "these controls were drawn by hand". Built from
 * the `copies` each shot records (`drawn-parts.mjs`): copies of one job with one look are one group, which one variant of the
 * shared part replaces; each group carries a few pictures cut from the screens it is on.
 */
import { createHash } from "node:crypto";

/** Pictures cut per group: enough to recognize it, never a wall of crops. */
export const CROPS_PER_GROUP = 6;
/** Room kept around a crop, in picture pixels, so a control is seen with its edge. */
const ROOM = 8;

/**
 * A look's style, the part that makes two controls read as the same one: its fill, text color, border and corners (the first
 * four fields of `elementLook`). Its size (type, height, padding) is what a shared part's size setting changes, so copies of one
 * style in two sizes are one group, one variant to replace them with.
 */
export const styleOf = (look) => String(look ?? "").split("|").slice(0, 4).join("|");

/**
 * `shots`: [{ canvas, screenId, file, copies, scale? }]. Returns the groups, most copies first: { id, job, look (the style), sizes,
 * count, members: [{ canvas, screenId, file, box, by, look, scale? }], screens: [{ canvas, screenId }], by: [component names] }. A
 * group's id is stable for the same job and style, so a reviewer's answer to it holds across captures.
 */
export function copyGroups(shots) {
  const groups = new Map();
  for (const shot of shots) {
    for (const [job, boxes] of Object.entries(shot.copies ?? {})) {
      for (const { look, by, group: like, part, ...box } of boxes) {
        const style = styleOf(look);
        /* A copy matched to a part's own picture (`realCopies` in cleanup.mjs) is grouped by that part, else by its style. */
        const key = like ? `${job}\n${like}` : `${job}\n${style}`;
        if (!groups.has(key)) {
          const id = `copies-${createHash("sha256").update(key).digest("hex").slice(0, 10)}`;
          groups.set(key, { id, job, look: style, ...(part ? { part } : {}), members: [] });
        }
        /* A 2x picture's scale goes with its box, which stays in CSS pixels, so the crop is cut from the right pixels. */
        groups.get(key).members.push({ canvas: shot.canvas, screenId: shot.screenId, file: shot.file, box, by, look: look ?? "", ...(shot.scale > 1 ? { scale: shot.scale } : {}) });
      }
    }
  }
  return [...groups.values()]
    .map((group) => {
      const screens = [];
      for (const one of group.members)
        if (!screens.some((seen) => seen.canvas === one.canvas && seen.screenId === one.screenId)) screens.push({ canvas: one.canvas, screenId: one.screenId });
      const sizes = [...new Set(group.members.map((one) => one.look.split("|").slice(4).join("|")))];
      return { ...group, sizes, count: group.members.length, screens, by: [...new Set(group.members.map((one) => one.by).filter(Boolean))] };
    })
    .sort((a, b) => b.count - a.count || a.id.localeCompare(b.id));
}

/** The members a group shows: one per screen first, so its crops come from as many screens as it is on. */
export function shownMembers(group, max = CROPS_PER_GROUP) {
  const seen = new Set();
  const first = [];
  const rest = [];
  for (const one of group.members) {
    const key = `${one.canvas}/${one.screenId}`;
    (seen.has(key) ? rest : first).push(one);
    seen.add(key);
  }
  return [...first, ...rest].slice(0, max);
}

/**
 * Cuts each `{ bytes, box, scale? }` out of its picture in a browser page (where the pictures decode, as visual-delta.mjs does), with
 * a little room around it (`room`, in CSS pixels; none to read a control's own look). `box` is in CSS pixels, as the shot records
 * it; `scale` is the shot's device pixels per CSS pixel (1 when absent), so the crop of a 2x picture is the same region at twice
 * the pixels. Returns PNG bytes per item, or null for one whose picture did not decode.
 */
export async function cropPictures({ context, items, room = ROOM }) {
  if (items.length === 0) return [];
  const page = await context.newPage();
  try {
    await page.goto("about:blank");
    const out = await page.evaluate(
      async ({ shown, room }) => {
        const toBase64 = async (blob) => {
          const bytes = new Uint8Array(await blob.arrayBuffer());
          let text = "";
          for (let at = 0; at < bytes.length; at += 0x8000) text += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
          return btoa(text);
        };
        const results = [];
        for (const { b64, box, scale } of shown) {
          try {
            const bitmap = await createImageBitmap(await (await fetch(`data:application/octet-stream;base64,${b64}`)).blob());
            const x = Math.max(0, (box.x - room) * scale);
            const y = Math.max(0, (box.y - room) * scale);
            const w = Math.min(bitmap.width - x, (box.w + room * 2) * scale);
            const h = Math.min(bitmap.height - y, (box.h + room * 2) * scale);
            if (w < 1 || h < 1) {
              results.push(null);
              continue;
            }
            const canvas = new OffscreenCanvas(w, h);
            canvas.getContext("2d").drawImage(bitmap, x, y, w, h, 0, 0, w, h);
            results.push(await toBase64(await canvas.convertToBlob({ type: "image/png" })));
          } catch {
            results.push(null);
          }
        }
        return results;
      },
      { shown: items.map((one) => ({ b64: Buffer.from(one.bytes).toString("base64"), box: one.box, scale: one.scale ?? 1 })), room },
    );
    return out.map((one) => (one ? Buffer.from(one, "base64") : null));
  } finally {
    await page.close();
  }
}

/**
 * In a page: a box cut exactly out of a screen's picture (base64), clipped to the picture, as a PNG with its size; null when the
 * picture does not decode or the box misses it. `box` and the size returned are CSS pixels; `scale` is the picture's device pixels
 * per CSS pixel (1 when absent), so a cell cut from a 2x picture keeps its 2x pixels under its CSS size. Self-contained: the
 * Design System capture (system-capture.mjs) hands it to `page.evaluate`.
 */
export const CUT_OUT = async ({ b64, box, scale = 1 }) => {
  const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(b64), (char) => char.charCodeAt(0))]));
  const x = Math.max(0, Math.round(box.x));
  const y = Math.max(0, Math.round(box.y));
  const w = Math.min(Math.round(bitmap.width / scale) - x, Math.round(box.w));
  const h = Math.min(Math.round(bitmap.height / scale) - y, Math.round(box.h));
  if (w < 1 || h < 1) return null;
  const canvas = new OffscreenCanvas(w * scale, h * scale);
  canvas.getContext("2d").drawImage(bitmap, x * scale, y * scale, w * scale, h * scale, 0, 0, w * scale, h * scale);
  const bytes = new Uint8Array(await (await canvas.convertToBlob({ type: "image/png" })).arrayBuffer());
  let text = "";
  for (let at = 0; at < bytes.length; at += 0x8000) text += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  return { b64: btoa(text), w, h };
};
