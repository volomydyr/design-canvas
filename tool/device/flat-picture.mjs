/**
 * Whether a phone's picture is one flat color: the app mid-reload or not yet drawn shows a white (or black) screen with only the
 * status bar on it. `flatShare(image)` is the share of the pixels of the app's own area (below the status bar band and above the
 * home indicator band) that are the most common color of that area, within the encoder's rounding; at FLAT_SHARE or more the
 * picture is flat.
 *
 * The bands are left out because iOS draws them on every picture, drawn app or not: counted, a blank screen and a sparse finished
 * one (a "coming soon" placeholder: an icon and two short lines on white, about 3 percent of the picture) land on the same share.
 * The color step is tight because a light fill (a gray card on white, 13 levels apart) is the app's drawing, not rounding.
 *
 *   flatShare({ w, h, data }) -> 0..1      isFlatPicture(bytes) -> Promise<boolean>   (a picture that cannot be decoded is not flat)
 */
import { decodePicture } from "../device-look.mjs";

/**
 * At this share of one color the app's area is flat. A blank app area is one color to the pixel; a placeholder with an icon and
 * two short lines draws about 2 percent of it.
 */
export const FLAT_SHARE = 0.997;
/** Levels of difference per channel that still count as the same color (a lossy encoder's rounding). */
const NEAR = 6;
/** Every so many pixels are counted: enough for a share, fast on a 1206x2622 picture. */
const STRIDE = 7;
/**
 * The bands iOS draws on every picture, as shares of the picture's height: the status bar (54 to 62 points of a phone's 874, 24
 * of a tablet's 1194) and the home indicator (34 points).
 */
export const TOP_BAND = 0.075;
export const BOTTOM_BAND = 0.04;

export function flatShare(image) {
  const { data } = image;
  const width = Number(image.w) > 0 ? Number(image.w) : 0;
  const height = Number(image.h) > 0 ? Number(image.h) : width > 0 ? Math.floor(data.length / 4 / width) : 0;
  /* The app's own area, as byte offsets; the whole picture when its size is not known. */
  const from = width > 0 ? Math.floor(height * TOP_BAND) * width * 4 : 0;
  const to = width > 0 ? Math.ceil(height * (1 - BOTTOM_BAND)) * width * 4 : data.length;
  const counts = new Map();
  let total = 0;
  for (let at = from; at + 3 < to; at += 4 * STRIDE) {
    const key = (data[at] << 16) | (data[at + 1] << 8) | data[at + 2];
    counts.set(key, (counts.get(key) ?? 0) + 1);
    total += 1;
  }
  if (total === 0) return 0;
  let top = 0;
  let most = -1;
  for (const [key, count] of counts) if (count > most) [top, most] = [key, count];
  const [r, g, b] = [top >> 16, (top >> 8) & 255, top & 255];
  let same = 0;
  for (let at = from; at + 3 < to; at += 4 * STRIDE)
    if (Math.abs(data[at] - r) <= NEAR && Math.abs(data[at + 1] - g) <= NEAR && Math.abs(data[at + 2] - b) <= NEAR) same += 1;
  return same / total;
}

export async function isFlatPicture(bytes) {
  try {
    return flatShare(await decodePicture(bytes)) >= FLAT_SHARE;
  } catch {
    return false;
  }
}
