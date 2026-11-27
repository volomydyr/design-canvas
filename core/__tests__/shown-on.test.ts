import * as React from "react";
import { describe, expect, it, vi } from "vitest";

/**
 * A comment answered on other frames (`shownOn`, a new section of options) is shown there by the review row: the first of those
 * frames this tab draws. Unworked, answered on its own frame, or with none of them on the tab, it lands where it was drawn.
 */
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => undefined }) }));
(globalThis as { React?: typeof React }).React = React;
const { boxAround, shownOnFrame } = await import("../canvas-view");

const frames = [
  { screenId: "nothing-found-1-checklist", groupId: "nothing-found" },
  { screenId: "still-looking-1-keeps-looking", groupId: "still-looking" },
  { screenId: "still-looking-2-ask-for-help", groupId: "still-looking" },
];
const worked = { screenId: "nothing-found-1-checklist", consumedAt: "2026-11-05T09:43:00Z" };

describe("shownOnFrame", () => {
  it("lands on the first frame of the new section that the tab draws", () => {
    expect(shownOnFrame({ ...worked, shownOn: ["gone", "still-looking-2-ask-for-help", "still-looking-1-keeps-looking"] }, frames)).toBe(frames[2]);
  });
  it("leaves a comment answered on its own frame, an unworked one, and one with nothing drawn here where they were drawn", () => {
    expect(shownOnFrame({ ...worked, shownOn: ["nothing-found-1-checklist", "still-looking-1-keeps-looking"] }, frames)).toBeUndefined();
    expect(shownOnFrame({ ...worked, consumedAt: null, shownOn: ["still-looking-1-keeps-looking"] }, frames)).toBeUndefined();
    expect(shownOnFrame({ ...worked, shownOn: ["gone"] }, frames)).toBeUndefined();
    expect(shownOnFrame(worked, frames)).toBeUndefined();
  });
});

describe("boxAround", () => {
  it("holds the answer's frame and the note's own outline together, so both are framed in one view", () => {
    const answer = { x: 2000, y: 100, w: 1024, h: 688 };
    const outline = { x: 120, y: 340, w: 300, h: 520 };
    expect(boxAround([answer, outline])).toEqual({ x: 120, y: 100, w: 2904, h: 760 });
    expect(boxAround([answer])).toEqual(answer);
  });
});
