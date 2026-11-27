import { describe, expect, it } from "vitest";

import { hangsBelow, placeBox } from "../picture-size";

/**
 * One rule places the tooltip and the comment box on a frame: below what they hang from when they fit above the bottom
 * limit (the window's edge, or the top of the review row for a comment box), else above.
 */
describe("hangsBelow", () => {
  it("hangs below when the panel clears the bottom limit", () => {
    expect(hangsBelow({ anchorBottom: 400, height: 300, gap: 12, bottom: 800 })).toBe(true);
  });
  it("hangs above when the panel would cross the bottom limit, as a comment box near the review row would", () => {
    /* The review row's top at 990 in a 1080 px window: a 260 px box under a region ending at 760 would reach 1032. */
    expect(hangsBelow({ anchorBottom: 760, height: 260, gap: 12, bottom: 990 - 12 })).toBe(false);
  });
  it("counts the gap, so a panel that only fits without it goes above", () => {
    expect(hangsBelow({ anchorBottom: 500, height: 300, gap: 12, bottom: 805 })).toBe(false);
    expect(hangsBelow({ anchorBottom: 500, height: 300, gap: 12, bottom: 812 })).toBe(true);
  });
});

/**
 * A comment box is kept whole between the top bars and the bottom limit: a box drawn near the top of the screen never opens
 * under the toolbar, where the words typed would be hidden.
 */
describe("placeBox", () => {
  const band = { gap: 12, top: 80, bottom: 818 };
  it("hangs below its region when it fits there, and above when only that fits, unmoved", () => {
    expect(placeBox({ regionTop: 300, regionBottom: 400, anchorBottom: 400, height: 215, ...band })).toEqual({ above: false, nudge: 0 });
    expect(placeBox({ regionTop: 500, regionBottom: 700, anchorBottom: 700, height: 215, ...band })).toEqual({ above: true, nudge: 0 });
  });
  it("moves a box that fits on neither side down from under the top bars, keeping its typing field in view", () => {
    /* At 1440x900: a card from 230 to 710, the review row at 830, a 215 px box. Moved down from the bars
       it covers 65 px of the card; moved up from the row it would cover 107 px of it. */
    const placed = placeBox({ regionTop: 230, regionBottom: 710, anchorBottom: 650, height: 215, ...band });
    expect(placed.above).toBe(true);
    expect(230 - 12 - 215 + placed.nudge).toBe(80);
  });
  it("moves a box up from the bottom limit when it covers less of its region there", () => {
    const placed = placeBox({ regionTop: 120, regionBottom: 700, anchorBottom: 700, height: 215, ...band });
    expect(placed.above).toBe(false);
    expect(700 + 12 + 215 + placed.nudge).toBe(818);
  });
  it("keeps the top edge in view when the box is taller than the band", () => {
    const placed = placeBox({ regionTop: 100, regionBottom: 140, anchorBottom: 120, height: 900, ...band });
    const boxTop = (placed.above ? 100 - 12 - 900 : 120 + 12) + placed.nudge;
    expect(boxTop).toBe(80);
  });
});
