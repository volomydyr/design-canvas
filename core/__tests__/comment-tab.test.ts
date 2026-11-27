// @vitest-environment jsdom
import * as React from "react";
import { describe, expect, it, vi } from "vitest";

import { belongsOnFrame, homeFrameOf } from "../comments-client";
import type { CanvasComment } from "../types";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => undefined }) }));
(globalThis as { React?: typeof React }).React = React;
const { commentShownAt, reviewQueue } = await import("../canvas-view");

/**
 * A comment lives where it was written (`writtenOn`): one tab and one frame instance, though the screen underneath is drawn on
 * several. One written before that was recorded lives where the review row has always placed it: the first tab, in the bar's
 * order, that draws its screen, on the frame of its flow. The review row walks each where it lives.
 */
const note = (id: string, screenId: string, extra: Partial<CanvasComment> = {}): CanvasComment => ({
  id,
  flowId: "items",
  screenId,
  label: screenId,
  route: "/",
  state: null,
  region: { xPct: 10, yPct: 10, wPct: 20, hPct: 20 },
  image: "",
  note: `words of ${id}`,
  createdAt: "2026-11-01T10:00:00.000Z",
  handedOffAt: "2026-11-01T10:01:00.000Z",
  consumedAt: "2026-11-01T10:02:00.000Z",
  ...extra,
});
const both = { tabs: ["kinds" as const, "flows" as const], device: "desktop" as const };

describe("a comment lives where it was written", () => {
  it("is shown on the tab it was written on, and an older one on the first tab that draws its screen", () => {
    expect(commentShownAt({ writtenOn: { view: "flows", group: "items" } }, both)).toEqual({ tab: "flows", device: "desktop" });
    expect(commentShownAt({ writtenOn: { view: "kinds", group: "Lists" } }, both)).toEqual({ tab: "kinds", device: "desktop" });
    expect(commentShownAt({}, both)).toEqual({ tab: "kinds", device: "desktop" });
    /* Its tab no longer draws the screen: where an older one lives, so it never goes homeless. */
    expect(commentShownAt({ writtenOn: { view: "explore", group: "q" } }, both)).toEqual({ tab: "kinds", device: "desktop" });
  });

  it("is drawn on the frame instance it was written on, before its flow's", () => {
    const frames = [
      { screenId: "item-detail", groupId: "items" },
      { screenId: "item-detail", groupId: "items-again" },
      { screenId: "item-detail", groupId: "Pages" },
    ];
    expect(homeFrameOf(note("c1", "item-detail", { writtenOn: { view: "flows", group: "items-again" } }), frames)?.groupId).toBe("items-again");
    expect(homeFrameOf(note("c2", "item-detail", { writtenOn: { view: "kinds", group: "Pages" } }), frames)?.groupId).toBe("Pages");
    /* An older one: its flow's frame, as before. */
    expect(homeFrameOf(note("c3", "item-detail"), frames)?.groupId).toBe("items");
    const one = note("c4", "item-detail", { writtenOn: { view: "flows", group: "items-again" } });
    expect(frames.filter((frame) => belongsOnFrame(one, frame, frames)).map((frame) => frame.groupId)).toEqual(["items-again"]);
  });

  it("is walked by the review row on its own tab: one total, written-on tabs first in the bar's order", () => {
    const spotOf = (id: string) => (id === "gone" ? null : both);
    const queue = reviewQueue({
      fresh: [],
      changed: [],
      comments: [
        note("c1", "a", { writtenOn: { view: "flows", group: "items" } }),
        note("c2", "b"),
        note("c3", "c", { writtenOn: { view: "kinds", group: "Pages" } }),
        note("c4", "gone", { writtenOn: { view: "flows", group: "items" } }),
      ],
      tabs: ["kinds", "flows", "explore"],
      spotOf,
    });
    expect(queue.map((item) => (item.kind === "comment" ? item.comment.id : item.screenId))).toEqual(["c2", "c3", "c1"]);
  });
});
