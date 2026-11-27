// @vitest-environment jsdom
import * as React from "react";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => undefined }) }));
(globalThis as { React?: typeof React }).React = React;
const { topFoldStep } = await import("../canvas-view");

/**
 * The top's fold decision is one step from what is measured. Played against a model of the page (the top narrower at each fold,
 * the switcher's title drawn at its natural width under its cap), it must end in a few steps whatever the widths, give one answer
 * for one window and content, and a second run from its answer changes nothing.
 */
type At = { fold: number; titleMax: number | null; shift: number };
/** A page: the top's width at each fold, the switcher's left part and its title's natural width, the zoom bar's left edge. */
const page = (window: number, natural: number, tops = [700, 660, 610, 560, 530, 520, 470, 440]) => (at: At) => {
  const cap = at.titleMax ?? (at.fold >= 5 ? 120 : null);
  const title = cap === null ? natural : Math.min(natural, cap);
  const switcherRight = 20 + 60 + title;
  const zoomLeft = window - 24 - (at.fold >= 3 ? 90 : 150);
  return { width: tops[at.fold], from: switcherRight + 8, to: zoomLeft - 8, middle: window / 2, title };
};
const settle = (measure: (at: At) => ReturnType<ReturnType<typeof page>>) => {
  let at: At = { fold: 0, titleMax: null, shift: 0 };
  let steps = 0;
  for (; steps < 60; steps += 1) {
    const next = topFoldStep(at, measure(at));
    if (!next) break;
    at = { ...at, ...next };
  }
  return { at, steps };
};

describe("the top's fold decision", () => {
  it("ends within nine changes (seven folds, one title step, the shift) at every window from 700 to 1440, with any title width", () => {
    for (let width = 700; width <= 1440; width += 5)
      for (const natural of [40, 70, 95, 119, 120, 180, 220]) {
        const { steps } = settle(page(width, natural));
        expect(steps, `${width} wide, a ${natural}px title`).toBeLessThanOrEqual(9);
      }
  });

  it("does not inch down when the title is already narrower than its cap (the step that looped)", () => {
    /* A short title under the 120px cap, and a top a pixel too wide: one title step, then the last fold. */
    const { at, steps } = settle(page(760, 70, [700, 660, 610, 560, 530, 520, 471, 440]));
    expect(steps).toBeLessThanOrEqual(9);
    expect(at.fold).toBeLessThanOrEqual(7);
  });

  it("gives one answer for one window and content, and a second run from it changes nothing", () => {
    for (let width = 700; width <= 800; width += 5) {
      const measure = page(width, 70);
      const first = settle(measure).at;
      expect(settle(measure).at).toEqual(first);
      expect(topFoldStep(first, measure(first))).toBeNull();
    }
  });

  it("only folds further within one pass", () => {
    const measure = page(740, 90);
    let at: At = { fold: 0, titleMax: null, shift: 0 };
    for (let i = 0; i < 20; i += 1) {
      const next = topFoldStep(at, measure(at));
      if (!next) break;
      if (next.fold !== undefined) expect(next.fold).toBeGreaterThan(at.fold);
      if (next.titleMax !== undefined) expect(at.titleMax).toBeNull();
      at = { ...at, ...next };
    }
  });
});
