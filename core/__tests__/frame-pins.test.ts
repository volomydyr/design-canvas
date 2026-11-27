import { describe, expect, it } from "vitest";

import { belongsOnFrame } from "../comments-client";
import { frameKey, pinsByFrame } from "../frame-pins";

/** One pass finds the same pins for every frame as asking each frame about each note, in the same order. */
describe("every frame's pins in one pass", () => {
  /* A screen drawn in two groups, a note filed under a flow and one filed under none, and one on a screen not drawn. */
  const frames = [
    { screenId: "a", groupId: "g1" },
    { screenId: "a", groupId: "g2" },
    { screenId: "b", groupId: "g1" },
    ...Array.from({ length: 60 }, (_, i) => ({ screenId: `s${i}`, groupId: `g${i % 4}` })),
  ];
  const pins = [
    { comment: { screenId: "a", flowId: "g2" }, n: 1 },
    { comment: { screenId: "a" }, n: 2 },
    { comment: { screenId: "a", flowId: "nowhere" }, n: 3 },
    { comment: { screenId: "gone" }, n: 4 },
    { comment: { screenId: "b", flowId: "g1" }, n: 5 },
    ...Array.from({ length: 200 }, (_, i) => ({ comment: { screenId: `s${(i * 7) % 61}`, flowId: `g${i % 5}` }, n: 6 + i })),
  ];

  it("matches belongsOnFrame for every frame", () => {
    const map = pinsByFrame(pins, frames);
    for (const frame of frames) {
      const slow = pins.filter((pin) => belongsOnFrame(pin.comment, frame, frames));
      expect(map.get(frameKey(frame.screenId, frame.groupId)) ?? []).toEqual(slow);
    }
  });

  it("files a note under its flow's frame, else the screen's first frame, and drops a note on no frame", () => {
    const map = pinsByFrame(pins.slice(0, 5), frames);
    expect(map.get(frameKey("a", "g2"))?.map((one) => one.n)).toEqual([1]);
    expect(map.get(frameKey("a", "g1"))?.map((one) => one.n)).toEqual([2, 3]);
    expect([...map.values()].flat().some((one) => one.n === 4)).toBe(false);
  });
});
