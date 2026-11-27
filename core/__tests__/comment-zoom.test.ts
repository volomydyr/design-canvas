// @vitest-environment jsdom
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { CanvasComment, CanvasDeclaration, CanvasScreen } from "../types";

/**
 * Opening a comment lands on its frame: the whole picture and the caption above it fitted in the window, at the zoom that fits
 * them (never past the fit's cap), whichever way it is opened: its pin pressed from a zoomed-out view, the review row's first
 * entry, its Next arrow, Approve & Next. Never the whole layout, never a box spanning far-apart frames, never left where it was.
 */
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => undefined }) }));
(globalThis as { React?: typeof React }).React = React;
const { CanvasView, commentLanding } = await import("../canvas-view");
const { noteLanding } = await import("../note-landing");

const SCALE = 0.8;
/** The window the surface is measured as: jsdom lays nothing out, so every element reports this size. */
const WINDOW = { w: 1440, h: 900 };
/** The room kept above a grouped frame for its caption (graph-layout). */
const CAPTION = 90;

const screen = (id: string, extra: Partial<CanvasScreen> = {}) =>
  ({ id, label: id, route: `/design-canvas/explore/look/q/${id}?state=default`, kind: "Look", ...extra }) as CanvasScreen;
/* Two options, each a row of two steps: the frames a comment sits on are in rows of several steps, on the Exploration tab. */
const DECLARATION = {
  title: "Look",
  note: "n",
  viewport: { w: 1440, h: 900 },
  frameScale: SCALE,
  flows: [],
  explorations: [
    {
      id: "look",
      surface: "Look",
      title: "How does it look?",
      note: "N",
      screens: [screen("look-1"), screen("look-1b", { under: "look-1" }), screen("look-2"), screen("look-2b", { under: "look-2" })],
    },
  ],
} as unknown as CanvasDeclaration;
const shot = (screenId: string) => ({
  screenId,
  url: `/${screenId}`,
  file: `${screenId}.png`,
  w: 1440,
  h: 900,
  bytes: 1,
  capturedAt: "2026-11-10T10:00:00.000Z",
  claims: [],
  stable: true,
  tries: 1,
  hash: screenId,
});
const SHOTS = ["look-1", "look-1b", "look-2", "look-2b"].map(shot);
const REGION = { xPct: 80, yPct: 70, wPct: 15, hPct: 20 };
const worked = (id: string, screenId: string, extra: Partial<CanvasComment> = {}) =>
  ({
    id,
    flowId: "look",
    screenId,
    label: screenId,
    route: `/${screenId}`,
    state: null,
    region: REGION,
    image: "",
    note: "Tighter",
    createdAt: "2026-11-10T09:00:00.000Z",
    consumedAt: "2026-11-10T09:30:00.000Z",
    ...extra,
  }) as CanvasComment;

let comments: CanvasComment[] = [];
const answer = (body: unknown) => new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
const fakeServer = async (input: RequestInfo | URL) => {
  const url = String(input);
  if (url.includes("/api/design-canvas/comments")) return answer({ comments, waiting: {}, viewedAt: "2026-11-10T08:00:00.000Z" });
  if (url.includes("/api/design-canvas/shots") && !url.includes("system=1") && !url.includes("cleanup=1")) return answer({ shots: SHOTS });
  return new Response("Not found", { status: 404 });
};

describe("commentLanding", () => {
  const frames = [
    { screenId: "a", groupId: "g", node: { x: 0, y: 0, w: 1152, h: 720 }, caption: CAPTION },
    { screenId: "b", groupId: "g", node: { x: 9000, y: 6000, w: 1152, h: 720 }, caption: CAPTION },
  ];
  it("is the comment's own frame with its caption, not a box around it and frames far from it", () => {
    expect(commentLanding({ screenId: "a", flowId: "g", consumedAt: "x", shownOn: ["b"] }, frames)).toEqual({
      box: { x: 0, y: -CAPTION, w: 1152, h: 720 + CAPTION },
      picture: { x: 0, y: 0, w: 1152, h: 720 },
      home: true,
    });
  });
  it("is the frame its answer is shown on when its own frame is not drawn here, and nothing when neither is", () => {
    expect(commentLanding({ screenId: "gone", consumedAt: "x", shownOn: ["b"] }, frames)).toEqual({
      box: { x: 9000, y: 6000 - CAPTION, w: 1152, h: 720 + CAPTION },
      picture: { x: 9000, y: 6000, w: 1152, h: 720 },
      home: false,
    });
    expect(commentLanding({ screenId: "gone" }, frames)).toBeUndefined();
  });
});

describe("opening a comment fits its frame in the window", () => {
  let host: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    /* c2 is answered on another frame of the canvas: the case that used to frame both together, far zoomed out. */
    comments = [worked("c1", "look-2b"), worked("c2", "look-1", { shownOn: ["look-2b"] })];
    vi.stubGlobal("fetch", vi.fn(fakeServer));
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
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const wait = (ms: number) => act(async () => new Promise((done) => setTimeout(done, ms)));
  const settle = async () => {
    for (let i = 0; i < 6; i += 1) await wait(10);
  };
  /** Longer than the camera's glide and the pin's opening after it. */
  const landed = () => wait(400);
  const openPin = () => host.querySelector("[data-canvas-pin-open]")?.getAttribute("data-canvas-pin-open") ?? null;
  const press = async (button: Element | null | undefined) => {
    expect(button).toBeTruthy();
    await act(async () => (button as HTMLButtonElement).click());
    await settle();
  };
  const camera = () => (window as unknown as { __devCanvas: { read: () => { x: number; y: number; z: number } } }).__devCanvas.read();
  /** A frame's picture and caption as laid out now, in world pixels. */
  const frameWithCaption = (screenId: string) => {
    const frame = host.querySelector(`[data-canvas-screen="${screenId}"]`)?.closest<HTMLElement>('div.absolute[style*="left"]');
    const x = Number.parseFloat(frame?.style.left ?? "NaN");
    const y = Number.parseFloat(frame?.style.top ?? "NaN");
    return { x, y: y - CAPTION, w: 1440 * SCALE, h: 900 * SCALE + CAPTION };
  };
  /**
   * The camera a note's landing gives (`noteLanding`): its frame and caption centered in the free rectangle, here the whole window
   * (jsdom draws no bars), with room for its box, measured here at no height.
   */
  const expectFitted = (screenId: string) => {
    const box = frameWithCaption(screenId);
    const picture = { x: box.x, y: box.y + CAPTION, w: box.w, h: box.h - CAPTION };
    const { x, y, z } = noteLanding({ free: { x: 0, y: 0, w: WINDOW.w, h: WINDOW.h }, frame: box, picture, region: REGION, boxH: 0 });
    const at = camera();
    expect(at.z).toBeCloseTo(z, 3);
    expect(at.x).toBeCloseTo(x, 0);
    expect(at.y).toBeCloseTo(y, 0);
    /* The whole frame and its caption are on screen. */
    expect(box.x * at.z + at.x).toBeGreaterThanOrEqual(0);
    expect(box.y * at.z + at.y).toBeGreaterThanOrEqual(0);
    expect((box.x + box.w) * at.z + at.x).toBeLessThanOrEqual(WINDOW.w);
    expect((box.y + box.h) * at.z + at.y).toBeLessThanOrEqual(WINDOW.h);
  };
  const render = async () => {
    await act(async () => root.render(createElement(CanvasView, { declaration: DECLARATION, canvas: "look" })));
    await settle();
  };

  it("when its pin is pressed from the zoomed-out view", async () => {
    await render();
    const opening = camera().z;
    await press(host.querySelector('[data-canvas-pin="c1"]'));
    await landed();
    expect(openPin()).toBe("c1");
    expect(camera().z).toBeGreaterThan(opening);
    expectFitted("look-2b");
  });

  it("when the review row opens its first comment and steps to the next, one answered on another frame", async () => {
    await render();
    await press(host.querySelector('[data-canvas-review] button[title="Go to this one"]'));
    await landed();
    const first = openPin();
    expect(first).not.toBeNull();
    expectFitted(first === "c1" ? "look-2b" : "look-1");
    await press(host.querySelector('[data-canvas-review] button[aria-label="Next"]'));
    await landed();
    const second = openPin();
    expect(second).not.toBe(first);
    /* c2's own frame, where its card and Approve are, not a box around it and the frame its answer is on. */
    expectFitted(second === "c1" ? "look-2b" : "look-1");
  });
});
