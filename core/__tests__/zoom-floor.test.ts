// @vitest-environment jsdom
import * as React from "react";
import { act, createElement, createRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The smallest zoom: the fixed 4 percent, or lower where the tab's whole board needs less to fit the window (the surface's fit,
 * with its usual margin), so a tall board can always be seen whole. A board that fits at 4 percent keeps 4 percent.
 */
(globalThis as { React?: typeof React }).React = React;
const { CanvasSurface, fitZoom, freeBand, shownZoom, zoomFloor } = await import("../canvas-surface");
type Handle = import("../canvas-surface").CanvasSurfaceHandle;

/** The video canvas's window, and its phone tab: one column of sections about 71,500 world pixels tall. */
const WINDOW = { w: 1472, h: 828 };
const TALL = { x: 0, y: 0, w: 1200, h: 71_500 };
const SMALL = { x: 0, y: 0, w: 9000, h: 6000 };
const FIT_PADDING = 120;

describe("the zoom floor", () => {
  it("is 4 percent for a board that fits at 4 percent or more", () => {
    expect(zoomFloor(SMALL, WINDOW)).toBe(0.04);
    expect(zoomFloor({ x: 0, y: 0, w: 0, h: 0 }, WINDOW)).toBe(0.04);
    expect(zoomFloor({ x: 0, y: 0, w: 400, h: 300 }, WINDOW)).toBe(0.04);
  });

  it("drops to the zoom that fits the whole board, with the fit's margin, when that is under 4 percent", () => {
    const floor = zoomFloor(TALL, WINDOW);
    expect(floor).toBeCloseTo((WINDOW.h - FIT_PADDING * 2) / TALL.h, 6);
    expect(floor).toBeLessThan(0.04);
    expect(floor).toBe(fitZoom(TALL, WINDOW));
    /* A board too wide rather than too tall drops the same way. */
    expect(zoomFloor({ x: 0, y: 0, w: 60_000, h: 800 }, WINDOW)).toBeCloseTo((WINDOW.w - FIT_PADDING * 2) / 60_000, 6);
  });

  it("stays above zero in a window smaller than the fit's margins", () => {
    expect(zoomFloor(TALL, { w: 200, h: 200 })).toBe(0.04);
  });
});

describe("the zoom readout", () => {
  it("reads as before from 4 to 125 percent", () => {
    expect(shownZoom(0.04)).toBe(10);
    expect(shownZoom(1.25)).toBe(100);
    expect(shownZoom(0.3)).toBe(29);
    expect(shownZoom(5)).toBe(100);
  });

  it("goes on below 4 percent in proportion, never reaching 0, and every zoom out step still moves it until the low numbers", () => {
    expect(shownZoom(0.02)).toBe(5);
    expect(shownZoom(0.032)).toBe(8);
    expect(shownZoom(0.0082)).toBe(2);
    expect(shownZoom(0.0001)).toBe(1);
    let last = Infinity;
    for (let z = 1.25; z > 0.001; z /= 1.25) {
      const shown = shownZoom(z);
      expect(shown).toBeLessThanOrEqual(last);
      last = shown;
    }
  });
});

describe("the surface at the floor", () => {
  let host: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue({
      x: 0,
      y: 0,
      left: 0,
      top: 0,
      width: WINDOW.w,
      height: WINDOW.h,
      right: WINDOW.w,
      bottom: WINDOW.h,
      toJSON: () => ({}),
    } as DOMRect);
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.restoreAllMocks();
  });

  const wait = (ms: number) => act(async () => new Promise((done) => setTimeout(done, ms)));
  const mount = async (world: { x: number; y: number; w: number; h: number }) => {
    const ref = createRef<Handle>();
    await act(async () => root.render(createElement(CanvasSurface, { ref, world, opening: world }, null)));
    /* Past the opening's glide. */
    await wait(400);
    return ref;
  };
  const zoomOutFully = async (ref: React.RefObject<Handle>) => {
    for (let i = 0; i < 40; i += 1) act(() => ref.current!.zoomBy(1 / 1.25));
    await wait(400);
  };

  it("opens a tall board fitted whole and centred, and zooming out stops there", async () => {
    const ref = await mount(TALL);
    const floor = zoomFloor(TALL, WINDOW);
    const opened = ref.current!.read();
    expect(opened.z).toBeCloseTo(floor, 6);
    expect(opened.y + TALL.y * opened.z).toBeCloseTo(FIT_PADDING, 3);
    expect(opened.y + (TALL.y + TALL.h) * opened.z).toBeCloseTo(WINDOW.h - FIT_PADDING, 3);
    expect(opened.x + (TALL.x + TALL.w / 2) * opened.z).toBeCloseTo(WINDOW.w / 2, 3);
    act(() => ref.current!.zoomBy(4));
    await wait(400);
    expect(ref.current!.read().z).toBeGreaterThan(floor * 3);
    await zoomOutFully(ref);
    expect(ref.current!.read().z).toBeCloseTo(floor, 6);
    /* Fit Everything lands on the same whole board. */
    act(() => ref.current!.frame(TALL));
    await wait(400);
    expect(ref.current!.read().z).toBeCloseTo(floor, 6);
  });

  it("keeps 4 percent as the floor for a board that fits above it", async () => {
    const ref = await mount(SMALL);
    await zoomOutFully(ref);
    expect(ref.current!.read().z).toBeCloseTo(0.04, 6);
  });
});

describe("a fit centred under the bars", () => {
  const bar = (top: number, bottom: number) => ({ top, bottom, height: bottom - top, width: 400 });

  it("takes the free band from the bars along the top and the bottom, and nothing else", () => {
    expect(freeBand([], WINDOW.h)).toEqual({ top: 0, bottom: 0 });
    expect(freeBand([bar(14, 68), bar(18, 64)], WINDOW.h)).toEqual({ top: 68, bottom: 0 });
    expect(freeBand([bar(14, 68), bar(760, 808)], WINDOW.h)).toEqual({ top: 68, bottom: 68 });
    /* A side list down the left and a panel spanning the window are not bars. */
    expect(freeBand([bar(84, 700), bar(0, WINDOW.h)], WINDOW.h)).toEqual({ top: 0, bottom: 0 });
    expect(freeBand([{ ...bar(14, 68), width: 0 }], WINDOW.h)).toEqual({ top: 0, bottom: 0 });
  });

  let host: HTMLDivElement;
  let root: Root;
  let bars: HTMLElement[];
  const rect = (top: number, bottom: number, left = 0, right = WINDOW.w) =>
    ({ x: left, y: top, left, top, right, bottom, width: right - left, height: bottom - top, toJSON: () => ({}) }) as DOMRect;
  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    bars = [];
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      const at = bars.indexOf(this as HTMLElement);
      if (at === 0) return rect(14, 68, 400, 1072);
      if (at === 1) return rect(760, 808, 500, 972);
      return rect(0, WINDOW.h);
    });
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    bars.forEach((one) => one.remove());
    vi.restoreAllMocks();
  });
  const addBar = () => {
    const el = document.createElement("div");
    el.setAttribute("data-canvas-chrome", "");
    document.body.appendChild(el);
    bars.push(el);
  };
  const wait = (ms: number) => act(async () => new Promise((done) => setTimeout(done, ms)));
  const gaps = (at: { y: number; z: number }, top: number, bottom: number) => ({
    above: at.y + TALL.y * at.z - top,
    below: WINDOW.h - bottom - (at.y + (TALL.y + TALL.h) * at.z),
  });

  it("leaves equal gaps between the board and the toolbar above and the window's edge below, at the floor", async () => {
    addBar();
    const ref = createRef<Handle>();
    await act(async () => root.render(createElement(CanvasSurface, { ref, world: TALL, opening: TALL }, null)));
    await wait(400);
    const at = ref.current!.read();
    expect(at.z).toBeCloseTo(zoomFloor(TALL, WINDOW), 6);
    const { above, below } = gaps(at, 68, 0);
    expect(above).toBeGreaterThan(0);
    expect(above).toBeCloseTo(below, 3);
    /* Zooming in and out again keeps the board where it is; a fit puts it back in the middle of the band. */
    act(() => ref.current!.frame(TALL));
    await wait(400);
    const again = gaps(ref.current!.read(), 68, 0);
    expect(again.above).toBeCloseTo(again.below, 3);
  });

  it("leaves equal gaps above a bottom row that shows too", async () => {
    addBar();
    addBar();
    const ref = createRef<Handle>();
    await act(async () => root.render(createElement(CanvasSurface, { ref, world: TALL, opening: TALL }, null)));
    await wait(400);
    const { above, below } = gaps(ref.current!.read(), 68, WINDOW.h - 760);
    expect(above).toBeGreaterThan(0);
    expect(above).toBeCloseTo(below, 3);
  });

  it("re-centres the opening view when a bottom row shows after the opening fit", async () => {
    addBar();
    const ref = createRef<Handle>();
    await act(async () => root.render(createElement(CanvasSurface, { ref, world: TALL, opening: TALL }, null)));
    await wait(400);
    const first = gaps(ref.current!.read(), 68, 0);
    expect(first.above).toBeCloseTo(first.below, 3);
    await act(async () => addBar());
    await wait(400);
    const { above, below } = gaps(ref.current!.read(), 68, WINDOW.h - 760);
    expect(above).toBeGreaterThan(0);
    expect(above).toBeCloseTo(below, 3);
    expect(ref.current!.read().z).toBeCloseTo(zoomFloor(TALL, WINDOW), 6);
  });

  it("never moves a view the person has zoomed, panned or pressed anything on when a bar shows", async () => {
    for (const move of ["zoom", "pan", "press"] as const) {
      addBar();
      const ref = createRef<Handle>();
      await act(async () => root.render(createElement(CanvasSurface, { key: move, ref, world: TALL, opening: TALL }, null)));
      await wait(400);
      if (move === "zoom") act(() => ref.current!.zoomBy(1.25));
      else if (move === "pan")
        act(() => {
          host.querySelector("[data-canvas-surface]")!.dispatchEvent(new WheelEvent("wheel", { deltaY: 90, bubbles: true, cancelable: true }));
        });
      /* A press on a bar's control (a menu opening below the toolbar is a bar too), the view itself untouched. */
      else act(() => void bars[0].dispatchEvent(new Event("pointerdown", { bubbles: true })));
      await wait(400);
      const before = ref.current!.read();
      await act(async () => addBar());
      await wait(400);
      expect(ref.current!.read(), move).toEqual(before);
      bars.forEach((one) => one.remove());
      bars = [];
    }
  });
});
