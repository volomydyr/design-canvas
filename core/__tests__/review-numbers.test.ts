// @vitest-environment jsdom
import * as React from "react";
import { describe, expect, it, vi } from "vitest";

import type { CanvasComment, CanvasDevice, ViewMode } from "../types";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => undefined }) }));
(globalThis as { React?: typeof React }).React = React;
const { keptOrder, noteNumbers, reviewQueue, withHidden } = await import("../canvas-view");

/**
 * The one count for notes and the review row's order:
 *   - the row's comments are numbered 1 to N in its walking order, every other note after them in the same order, notes drawn
 *     nowhere last, so each number names one note on the canvas;
 *   - with no review running, every note is numbered 1 to M in walking order;
 *   - the order the row walks is kept for the sitting: a note whose state changes (answered, sent back, approved, approval taken
 *     back) keeps its place, and a note that joins takes the place the walk gives it;
 *   - an approved note is drawn only while it is open.
 */
const TABS: ViewMode[] = ["kinds", "flows", "explore"];
const SPOTS: Record<string, { tabs: ViewMode[]; device: CanvasDevice }> = {
  desk: { tabs: ["kinds", "flows"], device: "desktop" },
  phone: { tabs: ["kinds", "flows"], device: "phone" },
  option: { tabs: ["explore"], device: "desktop" },
};
const spotOf = (screenId: string) => SPOTS[screenId] ?? null;
const note = (id: string, screenId: string, extra: Partial<CanvasComment> = {}) =>
  ({ id, flowId: "f", screenId, label: screenId, route: "/", state: null, region: { xPct: 1, yPct: 1, wPct: 1, hPct: 1 }, image: "", note: id, createdAt: "2026-11-01T00:00:00Z", ...extra }) as CanvasComment;
const worked = { consumedAt: "2026-11-02T00:00:00Z" };
const asked = { question: { text: "Which?", at: "2026-11-02T00:00:00Z" } };
const ids = (queue: ReturnType<typeof reviewQueue>) => queue.map((item) => (item.kind === "comment" ? item.comment.id : item.screenId));

describe("noteNumbers", () => {
  it("numbers the row's comments 1 to N in its order and every other note after them, in the same walking order", () => {
    const notes = [
      note("a", "phone", worked),
      note("b", "desk"),
      note("c", "option", worked),
      note("d", "desk", worked),
      note("e", "phone"),
      note("f", "desk", asked),
      note("g", "gone"),
    ];
    const row = reviewQueue({ fresh: [], changed: [], comments: notes.filter((one) => one.consumedAt || one.question), tabs: TABS, spotOf }).flatMap((item) => (item.kind === "comment" ? [item.comment] : []));
    expect(row.map((one) => one.id)).toEqual(["f", "d", "a", "c"]);
    const numbers = noteNumbers({ row, notes, tabs: TABS, spotOf });
    expect(Object.fromEntries(numbers)).toEqual({ f: 1, d: 2, a: 3, c: 4, b: 5, e: 6, g: 7 });
    expect(new Set(numbers.values()).size).toBe(notes.length);
  });

  it("numbers every note 1 to M in walking order when no review runs", () => {
    const notes = [note("a", "phone"), note("b", "option"), note("c", "desk")];
    expect(Object.fromEntries(noteNumbers({ row: [], notes, tabs: TABS, spotOf }))).toEqual({ c: 1, a: 2, b: 3 });
  });
});

describe("keptOrder", () => {
  const walk = (comments: CanvasComment[]) => reviewQueue({ fresh: [], changed: ["desk"], comments, tabs: TABS, spotOf });

  it("keeps a note's place when its state changes within the sitting", () => {
    const first = walk([note("a", "desk", worked), note("b", "desk", asked), note("c", "phone", worked)]);
    expect(ids(first)).toEqual(["b", "a", "c", "desk"]);
    const sitting = ["b", "a", "c"];
    /* b's question is answered: the walk would put it after a, the sitting keeps it first. */
    const answered = walk([note("a", "desk", worked), note("b", "desk", { ...worked, walkKeptAt: "2026-11-03T00:00:00Z" }), note("c", "phone", worked)]);
    expect(ids(answered)).toEqual(["a", "b", "c", "desk"]);
    expect(ids(keptOrder(answered, sitting))).toEqual(["b", "a", "c", "desk"]);
  });

  it("puts a note that joins where the walk gives it, and lets one that left go", () => {
    const now = walk([note("a", "desk", worked), note("d", "desk", worked), note("c", "phone", worked)]);
    expect(ids(keptOrder(now, ["c", "a", "b"]))).toEqual(["c", "d", "a", "desk"]);
  });

  it("is the walk itself at the start of a sitting", () => {
    const now = walk([note("a", "desk", worked)]);
    expect(keptOrder(now, [])).toBe(now);
  });
});

describe("withHidden", () => {
  it("hides an approved note unless it is the open one, keeping its number", () => {
    const approved = { comment: note("a", "desk", { ...worked, approvedAt: "2026-11-03T00:00:00Z" }), n: 4 };
    const waiting = { comment: note("b", "desk", worked), n: 5 };
    expect(withHidden(approved, null)).toEqual({ ...approved, hidden: true });
    expect(withHidden(approved, "a")).toBe(approved);
    expect(withHidden(waiting, null)).toBe(waiting);
  });
});
