// @vitest-environment jsdom
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { CanvasComment, CanvasDeclaration, CanvasScreen } from "../types";

/**
 * Approve & Next lands the camera on the next comment where its frame is drawn when the pin opens, even when the layout moved
 * on the way: a recapture applied while the approval was in flight, or while the camera was gliding to the next pin. The
 * canvas reloads its pictures every few seconds and holds them only while a pin is open, so a recapture made during a review
 * is applied in exactly the moment between one pin closing and the next one opening.
 */
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => undefined }) }));
(globalThis as { React?: typeof React }).React = React;
const { CanvasView } = await import("../canvas-view");
const { holdFrames, settled, until } = await import("./switch-settles");

const SCALE = 0.8;
const screen = (id: string, kind: string) => ({ id, label: id, route: `/${id}`, kind }) as CanvasScreen;
/* Two kinds stacked: a taller picture of `a1` pushes the whole `B` row, and `b1` with it, down. */
const DECLARATION = {
  title: "Trips",
  note: "n",
  viewport: { w: 1440, h: 900 },
  frameScale: SCALE,
  flows: [{ id: "f", title: "Flow", screens: [screen("a1", "A"), screen("a2", "A"), screen("b1", "B"), screen("b2", "B")], edges: [] }],
} as unknown as CanvasDeclaration;
const shot = (screenId: string, h = 900, hash = screenId) => ({
  screenId,
  url: `/${screenId}`,
  file: `${screenId}.png`,
  w: 1440,
  h,
  bytes: 1,
  capturedAt: "2026-11-10T10:00:00.000Z",
  claims: [],
  stable: true,
  tries: 1,
  hash,
});
const FIRST = ["a1", "a2", "b1", "b2"].map((one) => shot(one));
/* The agent's recapture of `a1`: a longer page. */
const RECAPTURED = [shot("a1", 3000, "a1-again"), shot("a2"), shot("b1"), shot("b2")];
const REGION = { xPct: 10, yPct: 10, wPct: 20, hPct: 20 };
const worked = (id: string, screenId: string) =>
  ({
    id,
    flowId: "f",
    screenId,
    label: screenId,
    route: `/${screenId}`,
    state: null,
    region: REGION,
    image: "",
    note: "Tighter",
    createdAt: "2026-11-10T09:00:00.000Z",
    consumedAt: "2026-11-10T09:30:00.000Z",
  }) as CanvasComment;

let comments: CanvasComment[] = [];
let shots = FIRST;
/** Lets an approval's request finish when the test says so. */
let finishDelete: (() => void) | null = null;
const answer = (body: unknown) => new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
const fakeServer = async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input);
  if (url.includes("/api/design-canvas/comments") && init?.method === "DELETE") {
    const gone = (new URL(url, "http://canvas.test").searchParams.get("ids") ?? "").split(",");
    await new Promise<void>((done) => (finishDelete = done));
    comments = comments.filter((one) => !gone.includes(one.id));
    return answer({ comments });
  }
  if (url.includes("/api/design-canvas/comments")) return answer({ comments, waiting: {}, viewedAt: "2026-11-10T08:00:00.000Z" });
  if (url.includes("/api/design-canvas/shots") && !url.includes("system=1") && !url.includes("cleanup=1")) return answer({ shots });
  return new Response("Not found", { status: 404 });
};

describe("Approve & Next lands on the next comment", () => {
  let host: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    comments = [worked("c1", "a1"), worked("c2", "b1")];
    shots = FIRST;
    finishDelete = null;
    vi.stubGlobal("fetch", vi.fn(fakeServer));
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  });

  const wait = (ms: number) => act(async () => new Promise((done) => setTimeout(done, ms)));
  const settle = async () => {
    for (let i = 0; i < 6; i += 1) await wait(10);
  };
  /** Once the camera has landed and the pin's box has opened, read from the canvas itself (`settled`). */
  const landed = () => settled(host);
  /** The canvas's own check for new pictures, as coming back to its browser tab runs it. */
  const poll = async () => {
    await act(async () => document.dispatchEvent(new Event("visibilitychange")));
    await settle();
  };
  const openPin = () => host.querySelector("[data-canvas-pin-open]")?.getAttribute("data-canvas-pin-open") ?? null;
  const press = async (button: Element | null | undefined) => {
    await act(async () => (button as HTMLButtonElement).click());
    await settle();
  };
  const approveAndNext = () => press([...host.querySelectorAll("[data-canvas-pin-open] button")].find((one) => one.textContent === "Approve & Next"));
  /**
   * The world point in the middle of the free rectangle: jsdom gives the surface no size and draws no bars, so a landing reads the
   * window (`freeRect`), and the frame is centered in it (`noteLanding`).
   */
  const cameraOn = () => {
    const camera = (window as unknown as { __devCanvas: { read: () => { x: number; y: number; z: number } } }).__devCanvas.read();
    return { x: (window.innerWidth / 2 - camera.x) / camera.z, y: (window.innerHeight / 2 - camera.y) / camera.z };
  };
  /** Where `focus` centres a comment: its whole frame as drawn now, with the caption above it (`commentLanding`). */
  const outlineCentre = (screenId: string) => {
    const frame = host.querySelector(`[data-canvas-screen="${screenId}"]`)?.closest<HTMLElement>('div.absolute[style*="left"]');
    const x = Number.parseFloat(frame?.style.left ?? "NaN");
    const y = Number.parseFloat(frame?.style.top ?? "NaN");
    const shotOf = shots.find((one) => one.screenId === screenId)!;
    const w = Math.round(shotOf.w * SCALE);
    const h = Math.round(shotOf.h * SCALE);
    return { x: x + w / 2, y: y - 90 + (h + 90) / 2 };
  };
  const reviewFirst = async () => {
    await act(async () => root.render(createElement(CanvasView, { declaration: DECLARATION, canvas: "trips" })));
    await until(() => host.querySelector('[data-canvas-review] button[title="Go to this one"]'));
    await press(host.querySelector('[data-canvas-review] button[title="Go to this one"]'));
    await landed();
    expect(openPin()).toBe("c1");
  };

  it("at once, without waiting for the approval to be saved: the approved note keeps its place, so nothing shifts", async () => {
    await reviewFirst();
    await approveAndNext();
    await landed();
    expect(openPin()).toBe("c2");
    expect(cameraOn().x).toBeCloseTo(outlineCentre("b1").x, 0);
    expect(cameraOn().y).toBeCloseTo(outlineCentre("b1").y, 0);
    /* No delete was asked for: the approval is a mark, and the note leaves when the review of the comments ends. */
    expect(finishDelete).toBeNull();
  });

  it("on the frame where it is now, when a recapture arrives while the camera glides to the next pin", async () => {
    await reviewFirst();
    shots = RECAPTURED;
    /* The frames held: the camera cannot land, so the recapture arrives while it is on its way, however fast the machine is. */
    const release = holdFrames();
    await approveAndNext();
    /* Gliding: the next pin is not open yet. */
    expect(openPin()).toBeNull();
    await poll();
    release();
    await landed();
    expect(openPin()).toBe("c2");
    expect(cameraOn().x).toBeCloseTo(outlineCentre("b1").x, 0);
    expect(cameraOn().y).toBeCloseTo(outlineCentre("b1").y, 0);
  });

  it("and the review row's Next does the same", async () => {
    await reviewFirst();
    shots = RECAPTURED;
    const release = holdFrames();
    await press(host.querySelector('[data-canvas-review] button[aria-label="Next"]'));
    expect(openPin()).toBeNull();
    await poll();
    release();
    await landed();
    expect(openPin()).toBe("c2");
    expect(cameraOn().y).toBeCloseTo(outlineCentre("b1").y, 0);
  });
});

/**
 * The review row keeps its place by item: the queue changes while the reviewer steps (the agent finishes a note, a note is
 * dismissed back to the agent, an approval), and Next goes to the item after the one in view, whatever moved.
 */
describe("the review row's place", () => {
  let host: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    shots = FIRST;
    vi.stubGlobal("fetch", vi.fn(fakeServer));
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  });

  const wait = (ms: number) => act(async () => new Promise((done) => setTimeout(done, ms)));
  const settle = async () => {
    for (let i = 0; i < 6; i += 1) await wait(10);
  };
  const poll = async () => {
    await act(async () => document.dispatchEvent(new Event("visibilitychange")));
    await settle();
  };
  const row = () => host.querySelector("[data-canvas-review]");
  const count = () => row()?.querySelector('button[title="Go to this one"]')?.textContent;
  const openPin = () => host.querySelector("[data-canvas-pin-open]")?.getAttribute("data-canvas-pin-open") ?? null;
  const step = async (label: string) => {
    await act(async () => (row()?.querySelector(`button[aria-label="${label}"]`) as HTMLButtonElement).click());
    await settled(host);
  };
  const start = async () => {
    await act(async () => root.render(createElement(CanvasView, { declaration: DECLARATION, canvas: "trips" })));
    await until(() => row()?.querySelector('button[title="Go to this one"]'));
    await act(async () => (row()?.querySelector('button[title="Go to this one"]') as HTMLButtonElement).click());
    await settled(host);
  };

  it("Next goes past the comment in view when the agent finishes an earlier one meanwhile", async () => {
    comments = [{ ...worked("c0", "a2"), consumedAt: null }, worked("c1", "a1"), worked("c2", "b1"), worked("c3", "b2")];
    await start();
    await step("Next");
    expect(openPin()).toBe("c2");
    expect(count()).toBe("2 of 3");
    /* The agent marks c0 worked: it joins the queue ahead of the comment in view. */
    comments = comments.map((one) => (one.id === "c0" ? worked("c0", "a2") : one));
    await poll();
    expect(count()).toBe("3 of 4");
    await step("Next");
    expect(openPin()).toBe("c3");
  });

  it("Next goes to the comment after the one in view when that one leaves the queue", async () => {
    comments = [worked("c1", "a1"), worked("c2", "b1"), worked("c3", "b2")];
    await start();
    await step("Next");
    expect(openPin()).toBe("c2");
    /* Dismissed with another round: back in the agent's queue, out of the reviewer's. */
    comments = comments.map((one) => (one.id === "c2" ? { ...one, consumedAt: null } : one));
    await poll();
    await step("Next");
    expect(openPin()).toBe("c3");
  });
});
