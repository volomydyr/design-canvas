/**
 * Whether a phone's picture is one flat color: the app mid-reload or not yet drawn shows a white (or black) screen with only the
 * status bar on it. `flatShare(image)` is the share of the picture's pixels within a few levels of its most common color; at
 * FLAT_SHARE or more the picture is flat. The web capture measures the same thing (`nearlyEmpty` and `FLAT_SHARE` in shoot.mjs);
 * once both are merged this file calls that measure instead of its own.
 *
 *   flatShare({ w, h, data }) -> 0..1      isFlatPicture(bytes) -> Promise<boolean>   (a picture that cannot be decoded is not flat)
 */
import { decodePicture } from "../device-look.mjs";

/** At this share of one color the picture is flat: the status bar of a white screen covers about 2 percent of a phone's picture. */
export const FLAT_SHARE = 0.97;
/** Levels of difference per channel that still count as the same color (the encoder's rounding). */
const NEAR = 8;
/** Every so many pixels are counted: enough for a share, fast on a 1206x2622 picture. */
const STRIDE = 7;

export function flatShare(image) {
  const { data } = image;
  const counts = new Map();
  let total = 0;
  for (let at = 0; at + 3 < data.length; at += 4 * STRIDE) {
    const key = `${data[at] >> 4},${data[at + 1] >> 4},${data[at + 2] >> 4}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
    total += 1;
  }
  if (total === 0) return 0;
  const [top] = [...counts].sort((a, b) => b[1] - a[1])[0];
  const [r, g, b] = top.split(",").map((one) => Number(one) * 16 + 8);
  let same = 0;
  for (let at = 0; at + 3 < data.length; at += 4 * STRIDE)
    if (Math.abs(data[at] - r) <= NEAR + 8 && Math.abs(data[at + 1] - g) <= NEAR + 8 && Math.abs(data[at + 2] - b) <= NEAR + 8) same += 1;
  return same / total;
}

export async function isFlatPicture(bytes) {
  try {
    return flatShare(await decodePicture(bytes)) >= FLAT_SHARE;
  } catch {
    return false;
  }
}
