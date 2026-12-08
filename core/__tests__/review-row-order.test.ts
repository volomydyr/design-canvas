// @vitest-environment jsdom
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

(globalThis as { React?: typeof React }).React = React;
const { ReviewRow } = await import("../canvas-review");

/**
 * The review row is one bar in one fixed arrangement, whatever is stepped through: the mode switch (where review mode is switched
 * on), the three kinds in a fixed order (comments, changed, new) with what is left of each, Previous and Next around one counter
 * over the whole review, and the mass action for the item's kind in a place that keeps its width. Keyboard order is the page's.
 */
type Kind = "comments" | "changed" | "new";
describe("the review row's one arrangement", () => {
  let host: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  const calls: string[] = [];
  const render = (
    onKind: Kind,
    {
      waiting = { comments: 3, changed: 2, new: 1 },
      totals = { comments: 4, changed: 2, new: 1 },
      index = 0,
      total = 7,
      done = false,
      mode = { open: false } as { open: boolean } | null,
      mass = true,
      parts = false,
      approved = false,
    } = {},
  ) =>
    act(() =>
      root.render(
        createElement(ReviewRow, {
          show: true,
          onKind,
          done,
          waiting,
          totals,
          index,
          total,
          onKindPress: (kind) => calls.push(`kind:${kind}`),
          onPrev: () => calls.push("prev"),
          onCurrent: () => calls.push("current"),
          onNext: () => calls.push("next"),
          onMass: mass ? () => calls.push("mass") : null,
          mode,
          onMode: (open) => calls.push(open ? "mode:review" : "mode:canvas"),
          parts,
          approved,
        }),
      ),
    );
  const bar = () => host.querySelector("[data-canvas-review]") as HTMLElement;
  const kinds = () => [...host.querySelectorAll("[data-canvas-review-kind]")].map((one) => one.getAttribute("data-canvas-review-kind"));
  const marked = () => [...host.querySelectorAll("[data-canvas-review-kind-on]")].map((one) => one.getAttribute("data-canvas-review-kind"));
  const counts = () => [...host.querySelectorAll("[data-canvas-review-kind-count]")].map((one) => one.textContent);
  const counter = () => host.querySelector("[data-canvas-review-counter]")?.textContent;
  const mass = () => host.querySelector("[data-canvas-review-mass] button")?.textContent ?? null;
  /** The row's buttons in keyboard order, by what they are labeled or say. */
  const tabOrder = () => [...host.querySelectorAll("[data-canvas-review-row] button")].map((one) => one.getAttribute("aria-label") ?? one.textContent?.trim());
  /** The bar's structure: each child's role, left to right, which must never change while the item, kind or mode does. */
  const shape = () =>
    [...bar().children].map((one) =>
      one.hasAttribute("data-canvas-review-mode-switch")
        ? "switch"
        : one.hasAttribute("data-canvas-review-kinds")
          ? "kinds"
          : one.hasAttribute("data-canvas-stepper")
            ? "stepper"
            : one.hasAttribute("data-canvas-review-mass")
              ? "mass"
              : "divider",
    );

  it("keeps the kinds in one order whichever is current, and marks only the current one", () => {
    for (const kind of ["comments", "changed", "new"] as const) {
      render(kind);
      expect(kinds()).toEqual(["comments", "changed", "new"]);
      expect(marked()).toEqual([kind]);
      expect(bar().getAttribute("data-canvas-review")).toBe(kind);
    }
  });

  it("draws every kind, a kind with nothing left included, its number reading 0", () => {
    render("comments", { waiting: { comments: 2, changed: 0, new: 0 } });
    expect(kinds()).toEqual(["comments", "changed", "new"]);
    expect(counts()).toEqual(["2", "0", "0"]);
  });

  it("never changes shape: switch, kinds, stepper, mass, a gap after the switch and a divider between the others, on every kind, in and out of the mode and on the closing step", () => {
    const expected = ["switch", "kinds", "divider", "stepper", "divider", "mass"];
    for (const kind of ["comments", "changed", "new"] as const)
      for (const open of [false, true]) {
        render(kind, { mode: { open } });
        expect(shape()).toEqual(expected);
      }
    /* Where the mass action can do nothing (the closing step, or comments that each wait for an answer), it and its divider are
       absent: the bar ends at the stepper. */
    const withoutMass = ["switch", "kinds", "divider", "stepper"];
    render("comments", { mode: { open: true }, done: true, waiting: { comments: 0, changed: 0, new: 0 } });
    expect(shape()).toEqual(withoutMass);
    render("comments", { mass: false });
    expect(shape()).toEqual(withoutMass);
  });

  it("leaves the switch out where review mode is not switched on", () => {
    render("comments", { mode: null });
    expect(shape()).toEqual(["kinds", "divider", "stepper", "divider", "mass"]);
  });

  it("counts over the whole review: the place among all items and their number", () => {
    render("changed", { index: 4, total: 7 });
    expect(counter()).toBe("5 of 7");
  });

  it("sizes the counter and the mass action for their longest content; each kind to its own number at the marked weight", () => {
    render("comments", { waiting: { comments: 120, changed: 3, new: 1 }, totals: { comments: 120, changed: 3, new: 1 }, total: 124 });
    const widest = (el: Element | null) => [...(el?.querySelectorAll("[data-widest]") ?? [])].map((one) => one.getAttribute("data-widest"));
    expect(widest(host.querySelector("[data-canvas-review-kind='comments']"))).toEqual(["888"]);
    expect(widest(host.querySelector("[data-canvas-review-kind='changed']"))).toEqual(["8"]);
    expect(widest(host.querySelector("[data-canvas-review-counter]"))).toEqual(["888 of 888", "Done"]);
    expect(widest(host.querySelector("[data-canvas-review-mass]"))).toEqual(["Approve All", "Mark All Seen"]);
    /* A smaller total later never narrows the counter's slot; a kind follows its own number. */
    render("comments", { waiting: { comments: 9, changed: 3, new: 1 }, totals: { comments: 9, changed: 3, new: 1 }, total: 13 });
    expect(widest(host.querySelector("[data-canvas-review-kind='comments']"))).toEqual(["8"]);
    expect(widest(host.querySelector("[data-canvas-review-counter]"))).toEqual(["888 of 888", "Done"]);
    /* Numbers in tabular figures, so the digits never shift. */
    expect(host.querySelector("[data-canvas-review-counter]")?.className).toContain("tabular-nums");
    expect(host.querySelector("[data-canvas-review-kind='comments']")?.className).toContain("tabular-nums");
  });

  it("the mass action is Approve All on a comment and Mark All Seen on a screen or part; when it can do nothing it is absent with its divider, its room kept unseen beside the bar so the bar's left edge holds still", () => {
    render("comments");
    expect(mass()).toBe("Approve All");
    expect(host.querySelector("[data-canvas-review-room]")).toBeNull();
    const dividers = () => host.querySelectorAll("[data-canvas-review] > span[aria-hidden='true']").length;
    const withMass = dividers();
    render("changed");
    expect(mass()).toBe("Mark All Seen");
    render("new", { parts: true });
    expect(mass()).toBe("Mark All Seen");
    render("comments", { mass: false });
    expect(mass()).toBeNull();
    /* No place and no divider in the bar: the bar ends at the counter. */
    expect(host.querySelector("[data-canvas-review-mass]")).toBeNull();
    expect(dividers()).toBe(withMass - 1);
    /* The room stands outside the bar, hidden from sight and from assistive technology. */
    const room = host.querySelector("[data-canvas-review-room]");
    expect(room).not.toBeNull();
    expect(room?.closest("[data-canvas-review]")).toBeNull();
    expect(room?.getAttribute("aria-hidden")).toBe("true");
    expect(room?.className).toContain("invisible");
  });

  it("the closing step: Done between the arrows, no kind marked, no mass action, the comments' color", () => {
    render("new", { mode: { open: true }, done: true, waiting: { comments: 0, changed: 0, new: 0 } });
    expect(counter()).toBe("Done");
    expect(marked()).toEqual([]);
    expect(counts()).toEqual(["0", "0", "0"]);
    expect(mass()).toBeNull();
    expect(bar().getAttribute("data-canvas-review")).toBe("comments");
    expect(bar().className).toContain("bg-[hsl(154_46%_31.5%)]");
  });

  it("the switch: Canvas and Review Mode, two buttons with aria-pressed, the part in effect filled; a press on the other part asks for it", () => {
    render("comments", { mode: { open: false } });
    const parts = () => [...host.querySelectorAll("[data-canvas-review-mode-part]")] as HTMLButtonElement[];
    expect(parts().map((one) => [one.textContent, one.getAttribute("aria-pressed")])).toEqual([
      ["Canvas", "true"],
      ["Review Mode", "false"],
    ]);
    calls.length = 0;
    act(() => parts()[0].click());
    act(() => parts()[1].click());
    expect(calls).toEqual(["mode:review"]);
    render("comments", { mode: { open: true } });
    expect(parts().map((one) => one.getAttribute("aria-pressed"))).toEqual(["false", "true"]);
    calls.length = 0;
    act(() => parts()[0].click());
    expect(calls).toEqual(["mode:canvas"]);
  });

  it("keyboard order runs left to right: switch, kinds, Previous, counter, Next, mass action", () => {
    render("changed");
    expect(tabOrder()).toEqual(["Canvas", "Review Mode", "Comments (3)", "Changed screens (2)", "New screens (1)", "Previous", "1 of 7", "Next", "Mark All Seen"]);
  });

  it("names the kinds by what they hold, parts on the Design System canvas", () => {
    render("comments", { parts: true, mode: null });
    expect(tabOrder().slice(0, 3)).toEqual(["Comments (3)", "Changed parts (2)", "New parts (1)"]);
  });

  it("a kind's press asks for that kind; the arrows and the counter ask for their own step", () => {
    render("comments");
    calls.length = 0;
    act(() => (host.querySelector("[data-canvas-review-kind='new']") as HTMLButtonElement).click());
    act(() => (host.querySelector("button[aria-label='Previous']") as HTMLButtonElement).click());
    act(() => (host.querySelector("[data-canvas-review-counter]") as HTMLButtonElement).click());
    act(() => (host.querySelector("button[aria-label='Next']") as HTMLButtonElement).click());
    expect(calls).toEqual(["kind:new", "prev", "current", "next"]);
  });

  it("the arrows carry no hint of their own; each kind carries the canvas's hint with its name", () => {
    render("comments");
    for (const name of ["Previous", "Next"]) {
      const arrow = host.querySelector(`button[aria-label='${name}']`) as HTMLElement;
      expect(arrow.getAttribute("title")).toBeNull();
      expect(arrow.closest("[data-canvas-new='review-hint']")).toBeNull();
    }
    for (const kind of ["comments", "changed", "new"]) {
      const control = host.querySelector(`[data-canvas-review-kind='${kind}']`) as HTMLElement;
      expect(control.closest("[data-canvas-new='review-hint']")).not.toBeNull();
    }
  });

  it("a kind under the pointer, or keyboard focus, tints the whole bar in its color while it stays; the current kind stays marked", () => {
    render("comments");
    const changed = host.querySelector("[data-canvas-review-kind='changed']") as HTMLElement;
    act(() => changed.dispatchEvent(new MouseEvent("pointerover", { bubbles: true, relatedTarget: document.body })));
    expect(bar().className).toContain("bg-[hsl(30_100%_36%)]");
    expect(bar().getAttribute("data-canvas-review-tint")).toBe("changed");
    expect(bar().getAttribute("data-canvas-review")).toBe("comments");
    expect(marked()).toEqual(["comments"]);
    expect(bar().className).toContain("transition-[opacity,transform,background-color]");
    act(() => changed.dispatchEvent(new MouseEvent("pointerout", { bubbles: true, relatedTarget: document.body })));
    expect(bar().className).toContain("bg-[hsl(154_46%_31.5%)]");
    expect(bar().hasAttribute("data-canvas-review-tint")).toBe(false);
  });

  it("a decided item turns the bar grey; every color is solid", () => {
    render("comments", { approved: true });
    expect(bar().className).toContain("bg-[rgb(92_95_95)]");
    expect(bar().getAttribute("data-canvas-review-approved")).toBe("");
    /* Only the bar's own enter and leave fade (`data-[open=…]:opacity-…`) may use an opacity. */
    expect(host.innerHTML).not.toMatch(/[\s"](?:(?:text|bg|fill|stroke)-white\/\d|opacity-\d)/);
  });
});
