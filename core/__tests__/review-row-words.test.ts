// @vitest-environment jsdom
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

(globalThis as { React?: typeof React }).React = React;
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const { ReviewRow, UndoBar } = await import("../canvas-review");
const { BAR_MOTION } = await import("../canvas-motion");

/**
 * The review row's last button says what it does: comments are approved ("Approve All"); new and changed screens, and new and
 * changed parts, are only marked seen ("Mark All Seen"). The undo bar enters and leaves with the row's own motion.
 */
describe("the review row's last button", () => {
  let host: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });
  const render = (onKind: "new" | "changed" | "comments", parts = false) =>
    act(() =>
      root.render(
        createElement(ReviewRow, {
          show: true,
          onKind,
          waiting: { new: 2, changed: 2, comments: 2 },
          totals: { new: 2, changed: 2, comments: 2 },
          index: 0,
          total: 6,
          onKindPress: () => {},
          onPrev: () => {},
          onCurrent: () => {},
          onNext: () => {},
          onMass: () => {},
          parts,
        }),
      ),
    );
  const last = () => [...host.querySelectorAll("[data-canvas-review] button")].at(-1)?.textContent;

  it("is Approve All on comments and Mark All Seen on screens and parts", () => {
    render("comments");
    expect(last()).toBe("Approve All");
    render("new");
    expect(last()).toBe("Mark All Seen");
    render("changed");
    expect(last()).toBe("Mark All Seen");
    render("new", true);
    expect(last()).toBe("Mark All Seen");
    render("changed", true);
    expect(last()).toBe("Mark All Seen");
  });

  it("the undo bar carries the row's motion", () => {
    act(() => root.render(createElement(UndoBar, { offer: { done: "approved", kind: "comments", count: 1 }, onUndo: () => {} })));
    const bar = host.querySelector("[data-canvas-undo]") as HTMLElement;
    for (const token of BAR_MOTION.split(" ")) expect(bar.classList.contains(token)).toBe(true);
    expect(bar.textContent).toBe("Approved 1Undo");
  });

  it("the undo bar after Mark All Seen says so, in the kind's color", () => {
    act(() => root.render(createElement(UndoBar, { offer: { done: "seen", kind: "new", count: 2 }, onUndo: () => {} })));
    const bar = host.querySelector("[data-canvas-undo]") as HTMLElement;
    expect(bar.getAttribute("data-canvas-undo")).toBe("seen");
    expect(bar.textContent).toBe("Marked Seen 2Undo");
    expect(bar.className).toContain("bg-[hsl(206_58%_36%)]");
  });
});
