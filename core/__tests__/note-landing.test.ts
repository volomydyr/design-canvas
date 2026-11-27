import { describe, expect, it } from "vitest";

import {
  BOX_GAP,
  LANDING_MARGIN,
  NOTE_BOX_W,
  READ_SHARE,
  READ_ZOOM_MAX,
  dropPct,
  noteLanding,
  opensAbove,
  placeOpenBox,
  readingZoom,
  type Rect,
  type RegionPct,
} from "../note-landing";

/** A window of 1440 by 900 less a top bar 72 high and a review row 80 high. */
const FREE: Rect = { x: 0, y: 72, w: 1440, h: 900 - 72 - 80 };
/** A desktop picture at the canvas's 0.8 scale, with its caption above. */
const CAPTION = 90;
const picture = (x: number, y: number, w: number, h: number): Rect => ({ x, y, w, h });
const withCaption = (p: Rect, caption = CAPTION): Rect => ({ x: p.x, y: p.y - caption, w: p.w, h: p.h + caption });
const region = (yPct: number, hPct = 6, xPct = 20, wPct = 30): RegionPct => ({ xPct, yPct, wPct, hPct });

/** Where the frame and the box stand on screen at a landing. */
function onScreen(land: { x: number; y: number; z: number; above: boolean }, frame: Rect, pic: Rect, r: RegionPct, boxH: number) {
  const s = (wx: number, wy: number) => ({ x: wx * land.z + land.x, y: wy * land.z + land.y });
  const top = pic.y + (r.yPct / 100) * pic.h;
  const anchor = top + (dropPct(r, pic.h) / 100) * pic.h;
  const boxTop = land.above ? s(0, top - BOX_GAP).y - boxH : s(0, anchor + BOX_GAP).y;
  const f0 = s(frame.x, frame.y);
  const f1 = s(frame.x + frame.w, frame.y + frame.h);
  return {
    frame: { left: f0.x, top: f0.y, right: f1.x, bottom: f1.y },
    box: { top: boxTop, bottom: boxTop + boxH },
    region: { top: s(0, top).y, bottom: s(0, top + (r.hPct / 100) * pic.h).y },
  };
}
const inside = (y0: number, y1: number, free: Rect) => y0 >= free.y - 0.01 && y1 <= free.y + free.h + 0.01;

describe("noteLanding: a screen shown whole", () => {
  const pic = picture(2000, 1000, 1152, 720);
  const frame = withCaption(pic);

  for (const [where, r] of [
    ["at the top", region(4)],
    ["in the middle", region(45)],
    ["low on the screen", region(84)],
    ["at the very bottom", region(95, 5)],
  ] as const) {
    it(`centers the frame in the free rectangle and keeps its box whole, for a note ${where}`, () => {
      const boxH = 170;
      const land = noteLanding({ free: FREE, frame, picture: pic, region: r, boxH });
      expect(land.long).toBe(false);
      expect(land.fits).toBe(true);
      const at = onScreen(land, frame, pic, r, boxH);
      expect((at.frame.left + at.frame.right) / 2).toBeCloseTo(FREE.x + FREE.w / 2, 6);
      expect((at.frame.top + at.frame.bottom) / 2).toBeCloseTo(FREE.y + FREE.h / 2, 6);
      expect(inside(at.frame.top, at.frame.bottom, FREE)).toBe(true);
      expect(inside(at.box.top - LANDING_MARGIN, at.box.bottom + LANDING_MARGIN, FREE)).toBe(true);
      expect(land.above).toBe(where === "at the very bottom");
    });
  }

  it("fits the frame alone when the box is not in the way, and makes room for a box low on the screen", () => {
    const fitAlone = Math.min((FREE.w - 2 * LANDING_MARGIN) / frame.w, (FREE.h - 2 * LANDING_MARGIN) / frame.h, 1);
    expect(noteLanding({ free: FREE, frame, picture: pic, region: region(10), boxH: 170 }).z).toBeCloseTo(fitAlone, 9);
    const low = noteLanding({ free: FREE, frame, picture: pic, region: region(84), boxH: 170 });
    expect(low.z).toBeLessThan(fitAlone);
    /* The room is exactly the box's: it ends at the free rectangle's margin. */
    const at = onScreen(low, frame, pic, region(84), 170);
    expect(at.box.bottom).toBeCloseTo(FREE.y + FREE.h - LANDING_MARGIN, 6);
  });

  it("lands every note of a screen at the same place when none needs room, so a second press lands where the first did", () => {
    const one = noteLanding({ free: FREE, frame, picture: pic, region: region(10), boxH: 170 });
    const two = noteLanding({ free: FREE, frame, picture: pic, region: region(30, 6, 70), boxH: 220 });
    expect(two).toEqual(one);
  });

  it("puts a phone frame whole and centered too", () => {
    const phone = picture(500, 300, 312, 675);
    const phoneFrame = withCaption(phone, 160);
    const land = noteLanding({ free: FREE, frame: phoneFrame, picture: phone, region: region(40), boxH: 170 });
    expect(land.long).toBe(false);
    const at = onScreen(land, phoneFrame, phone, region(40), 170);
    expect((at.frame.top + at.frame.bottom) / 2).toBeCloseTo(FREE.y + FREE.h / 2, 6);
    expect(inside(at.box.top, at.box.bottom, FREE)).toBe(true);
  });
});

describe("noteLanding: a long screen", () => {
  const pic = picture(0, 0, 1152, 4000);
  const frame = withCaption(pic);

  it(`is shown at reading size when the whole landing would be below ${READ_SHARE * 100} percent of it`, () => {
    const r = region(60, 3);
    const land = noteLanding({ free: FREE, frame, picture: pic, region: r, boxH: 170 });
    expect(land.long).toBe(true);
    expect(land.z).toBeCloseTo(readingZoom(FREE, frame), 9);
    expect(land.z).toBeLessThanOrEqual(READ_ZOOM_MAX);
    const at = onScreen(land, frame, pic, r, 170);
    /* Centered across, the area and the box in view. */
    expect((at.frame.left + at.frame.right) / 2).toBeCloseTo(FREE.x + FREE.w / 2, 6);
    expect(inside(at.region.top, at.region.bottom, FREE)).toBe(true);
    expect(inside(at.box.top - LANDING_MARGIN, at.box.bottom + LANDING_MARGIN, FREE)).toBe(true);
  });

  it("starts at the page's top for a note near it, not above the page", () => {
    const r = region(1, 1);
    const land = noteLanding({ free: FREE, frame, picture: pic, region: r, boxH: 170 });
    const at = onScreen(land, frame, pic, r, 170);
    expect(at.frame.top).toBeCloseTo(FREE.y + LANDING_MARGIN, 6);
  });

  it("is the one rule: just above the share the screen is shown whole, just below it at reading size", () => {
    const read = readingZoom(FREE, frame);
    /* A frame whose whole fit is exactly the share of reading size, made by its height. */
    const tall = (share: number) => {
      const h = (FREE.h - 2 * LANDING_MARGIN) / (share * read) - CAPTION;
      const p = picture(0, 0, 1152, h);
      return noteLanding({ free: FREE, frame: withCaption(p), picture: p, region: region(10), boxH: 100 });
    };
    expect(tall(READ_SHARE * 1.01).long).toBe(false);
    expect(tall(READ_SHARE * 0.99).long).toBe(true);
  });

  it("opens the box above a note at the very bottom of a long page", () => {
    const r = region(97, 2);
    expect(opensAbove(r)).toBe(true);
    const land = noteLanding({ free: FREE, frame, picture: pic, region: r, boxH: 170 });
    expect(land.above).toBe(true);
    const at = onScreen(land, frame, pic, r, 170);
    expect(inside(at.box.top - LANDING_MARGIN, at.region.bottom, FREE)).toBe(true);
  });

  it("opens the box above when under does not fit even after the view moves, and says so when neither side does", () => {
    const tallArea = region(40, 50);
    const land = noteLanding({ free: FREE, frame, picture: pic, region: tallArea, boxH: FREE.h - 2 * LANDING_MARGIN - 10 });
    expect(land.fits).toBe(false);
  });
});

describe("placeOpenBox", () => {
  const free = { top: 72, bottom: 820, left: 0, right: 1440 };
  const base = { free, boxLeft: 300, boxH: 200, above: false };

  it("keeps a box that fits under its area there, unmoved", () => {
    expect(placeOpenBox({ ...base, regionTop: 300, belowTop: 360, aboveBottom: 288 })).toEqual({ above: false, panY: 0, shiftX: 0, last: false });
  });

  it("moves the view, not the box, when there is no room under the area", () => {
    const placed = placeOpenBox({ ...base, regionTop: 600, belowTop: 660, aboveBottom: 588 });
    expect(placed.above).toBe(false);
    expect(placed.last).toBe(false);
    expect(placed.panY).toBeCloseTo(free.bottom - LANDING_MARGIN - (660 + 200), 9);
  });

  it("opens above only when under cannot show the area's top and the box together", () => {
    const placed = placeOpenBox({ ...base, boxH: 600, regionTop: 400, belowTop: 400 + 160, aboveBottom: 388 });
    expect(placed.above).toBe(true);
  });

  it("is the last resort only when no move shows both", () => {
    expect(placeOpenBox({ ...base, boxH: 800, regionTop: 300, belowTop: 360, aboveBottom: 288 }).last).toBe(true);
  });

  it("moves a box across into the free rectangle in a narrow window, never past its left edge", () => {
    const narrow = { top: 72, bottom: 820, left: 0, right: 600 };
    const placed = placeOpenBox({ ...base, free: narrow, boxLeft: 400, regionTop: 300, belowTop: 360, aboveBottom: 288 });
    expect(400 + placed.shiftX + NOTE_BOX_W).toBeLessThanOrEqual(narrow.right - LANDING_MARGIN);
    const tooNarrow = { ...narrow, right: 400 };
    expect(10 + placeOpenBox({ ...base, free: tooNarrow, boxLeft: 10, regionTop: 300, belowTop: 360, aboveBottom: 288 }).shiftX).toBe(LANDING_MARGIN);
  });
});
