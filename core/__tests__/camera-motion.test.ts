// @vitest-environment jsdom
import * as React from "react";
import { act, createElement, createRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The camera's own motion (`canvas-surface.tsx`), with the display's frames driven by hand:
 *   - the opening is placed, never glided into from the unplaced camera;
 *   - a glide's clock starts at its first frame, and a first frame that took long to reach the screen counts as one frame;
 *   - `whenLanded` calls back on the glide's last frame, or at once when nothing moves;
 *   - the settled zoom report, on which every picture may change size, comes one frame after the landing.
 */
(globalThis as { React?: typeof React }).React = React;
const { CanvasSurface, GLIDE_MS } = await import("../canvas-surface");
type Handle = import("../canvas-surface").CanvasSurfaceHandle;

const WORLD = { x: 0, y: 0, w: 4000, h: 3000 };

describe("the camera's motion", () => {
  let host: HTMLDivElement;
  let root: Root;
  let queue: Map<number, FrameRequestCallback>;
  let nextId: number;
  let clock: number;
  /** Runs one display frame at `at` milliseconds: every callback asked for before it, with that time. */
  const frame = (at: number) =>
    act(() => {
      clock = at;
      const due = [...queue.entries()];
      queue.clear();
      for (const [, callback] of due) callback(at);
    });
  /** Display frames every 16ms from `from` to `to`, as a screen at 60 frames a second gives them. */
  const frames = async (from: number, to: number) => {
    for (let at = from; at <= to; at += 16) await frame(at);
  };
  const worldTransform = () => (host.querySelector("[data-canvas-world]") as HTMLElement).style.transform;

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    queue = new Map();
    nextId = 1;
    clock = 1000;
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
      const id = nextId++;
      queue.set(id, callback);
      return id;
    });
    vi.stubGlobal("cancelAnimationFrame", (id: number) => void queue.delete(id));
    vi.spyOn(performance, "now").mockImplementation(() => clock);
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const open = async (onZoom?: (zoom: number, settled: boolean) => void) => {
    const ref = createRef<Handle>();
    await act(async () => root.render(createElement(CanvasSurface, { ref, world: WORLD, opening: WORLD, onZoom }, null)));
    return ref;
  };

  it("opens placed: the first transform shown is where the camera rests, and the frames after it do not move it", async () => {
    const ref = await open();
    const placed = worldTransform();
    expect(placed).toMatch(/scale\(/);
    for (let at = 1016; at <= 1600; at += 16) {
      await frame(at);
      expect(worldTransform()).toBe(placed);
    }
    expect(ref.current!.read()).toEqual(expect.objectContaining({ z: Number(/scale\(([^)]+)\)/.exec(placed)![1]) }));
  });

  it("starts a glide's clock at its first frame, not when the glide was asked for", async () => {
    const ref = await open();
    await frame(1016);
    const from = ref.current!.read();
    clock = 2000;
    act(() => ref.current!.moveTo({ ...from, x: from.x + 1000 }));
    /* The first frame comes 300ms later (the view drew something heavy first): the camera is still at the start, not landed. */
    await frame(2300);
    expect(ref.current!.read().x).toBeCloseTo(from.x, 5);
    await frame(2316);
    const early = ref.current!.read().x - from.x;
    expect(early).toBeGreaterThan(0);
    expect(early).toBeLessThan(500);
    await frame(2300 + GLIDE_MS + 1);
    expect(ref.current!.read().x).toBeCloseTo(from.x + 1000, 5);
  });

  it("counts a long first frame as one frame, so the move's first painted step is near its start", async () => {
    const ref = await open();
    await frame(1016);
    const from = ref.current!.read();
    act(() => ref.current!.moveTo({ ...from, x: from.x + 1000 }));
    await frame(1032);
    /* That frame took 200ms to reach the screen. */
    await frame(1232);
    const step = ref.current!.read().x - from.x;
    expect(step).toBeGreaterThan(0);
    /* One frame of an ease-out cubic over 240ms is about 20 percent; 200ms would be about 99 percent. */
    expect(step).toBeLessThan(300);
  });

  it("calls whenLanded on the glide's last frame, and at once when the camera is still", async () => {
    const ref = await open();
    await frame(1016);
    const still = vi.fn();
    act(() => void ref.current!.whenLanded(still));
    expect(still).toHaveBeenCalledTimes(1);

    const from = ref.current!.read();
    act(() => ref.current!.moveTo({ ...from, x: from.x + 500 }));
    const done = vi.fn();
    act(() => void ref.current!.whenLanded(done));
    await frames(1032, 1032 + GLIDE_MS / 2);
    expect(done).not.toHaveBeenCalled();
    await frames(1032 + GLIDE_MS / 2 + 16, 1032 + GLIDE_MS + 16);
    expect(done).toHaveBeenCalledTimes(1);
    expect(ref.current!.read().x).toBeCloseTo(from.x + 500, 5);

    /* A cancelled wait is never called. */
    act(() => ref.current!.moveTo({ ...from }));
    const dropped = vi.fn();
    let cancel = () => {};
    act(() => void (cancel = ref.current!.whenLanded(dropped)));
    cancel();
    for (let at = 1300; at <= 1700; at += 16) await frame(at);
    expect(dropped).not.toHaveBeenCalled();
  });

  it("reports the settled zoom one frame after the landing, not in the landing frame", async () => {
    const onZoom = vi.fn();
    const ref = await open(onZoom);
    for (let at = 1016; at <= 1100; at += 16) await frame(at);
    onZoom.mockClear();
    act(() => ref.current!.zoomBy(1.25));
    /* Frames up to the one that lands the glide (its clock starts at 1200, so 1200 + 240 is its last). */
    await frames(1200, 1200 + GLIDE_MS);
    /* Landed: the readout may follow, the settled report waits. */
    expect(onZoom.mock.calls.filter(([, settled]) => settled)).toHaveLength(0);
    await frame(1200 + GLIDE_MS + 16);
    const settled = onZoom.mock.calls.filter(([, settledNow]) => settledNow);
    expect(settled).toHaveLength(1);
    expect(settled[0][0]).toBeCloseTo(ref.current!.read().z, 6);
  });
});
