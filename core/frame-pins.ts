/**
 * design-canvas core: every frame's pins, found in one pass over the notes.
 *
 * A note is drawn on its home frame (`homeFrameOf`). Asking each frame in turn which notes are its own costs frames x notes x frames
 * comparisons per render, and a canvas renders every frame again on a tab or device switch, so a canvas with many frames and a long
 * history of notes spent seconds there. This finds each note's home once: notes x frames.
 */
import { homeFrameOf } from "./comments-client";

/** The key of a frame in `pinsByFrame`'s map. */
export const frameKey = (screenId: string, groupId: string) => `${groupId}\u0000${screenId}`;

/** Each frame's pins, in the order of `pins`, under `frameKey`; a frame with none is absent. */
export function pinsByFrame<P extends { comment: { screenId: string; flowId?: string } }, F extends { screenId: string; groupId: string }>(
  pins: P[],
  frames: F[],
): Map<string, P[]> {
  /* The frames of each screen, in their order, so a note's home is found among its own screen's frames only. */
  const byScreen = new Map<string, F[]>();
  for (const frame of frames) {
    const list = byScreen.get(frame.screenId);
    if (list) list.push(frame);
    else byScreen.set(frame.screenId, [frame]);
  }
  const out = new Map<string, P[]>();
  for (const pin of pins) {
    const home = homeFrameOf(pin.comment, byScreen.get(pin.comment.screenId) ?? []);
    if (!home) continue;
    const key = frameKey(home.screenId, home.groupId);
    const list = out.get(key);
    if (list) list.push(pin);
    else out.set(key, [pin]);
  }
  return out;
}
