/**
 * design-canvas — the round's craft check, measured once per picture (explore-round.mjs, step 9c).
 *
 * The craft check opens and measures every option's first-state frame on every round: about 3 s a frame, 54 s for 16 frames, also
 * when nothing of a frame changed since the last round. A frame whose picture this round is byte for byte the one the last craft
 * check measured (the capture manifest's `hash`), under the same directions and map, is drawn the same: its last result is used
 * again and only the other frames are opened. The kept results live beside the check's own files,
 * `design-canvas/rounds/<slug>/craft/kept.json`: `{ key, frames: { <id>: { hash, result } } }`.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

/** What every kept result also depends on: the directions' looks and references, and the map. */
export function craftKey(exploreDir) {
  const hash = createHash("sha256");
  for (const name of ["directions.json", "map.json"]) {
    try {
      hash.update(readFileSync(path.join(exploreDir, name)));
    } catch {
      hash.update(`no ${name}`);
    }
  }
  return hash.digest("hex").slice(0, 16);
}

export const keptFile = (io) => path.join(io, "kept.json");

export function readKept(io) {
  try {
    return JSON.parse(readFileSync(keptFile(io), "utf8"));
  } catch {
    return null;
  }
}

/**
 * `{ measure, reused }`: the frames to open now, and the last results of the frames whose picture and key did not change.
 * `shots`: the capture manifest's shots (`screenId`, `hash`). A frame with no picture hash is always measured.
 */
export function splitKept({ frames, shots, kept, key }) {
  const hashOf = new Map(shots.filter((shot) => shot?.screenId && shot.hash).map((shot) => [shot.screenId, shot.hash]));
  const reused = {};
  const measure = [];
  for (const frame of frames) {
    const hash = hashOf.get(frame.id);
    const last = kept?.key === key ? kept.frames?.[frame.id] : null;
    if (hash && last && last.hash === hash && last.result && !last.result.problem) reused[frame.id] = last.result;
    else measure.push(frame);
  }
  return { measure, reused };
}

/** Keep this round's results by picture hash, for the next round. */
export function writeKept(io, { key, shots, results }) {
  const hashOf = new Map(shots.filter((shot) => shot?.screenId && shot.hash).map((shot) => [shot.screenId, shot.hash]));
  const frames = {};
  for (const [id, result] of Object.entries(results ?? {})) if (hashOf.get(id) && result && !result.problem) frames[id] = { hash: hashOf.get(id), result };
  try {
    writeFileSync(keptFile(io), JSON.stringify({ key, frames }));
  } catch {
    /* The next round measures every frame again. */
  }
}
