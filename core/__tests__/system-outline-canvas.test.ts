// @vitest-environment jsdom
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { SystemManifest } from "../system";
import type { CanvasDeclaration } from "../types";

/**
 * The side list on the real canvas (`CanvasView`'s own wiring, not a stand-in): hidden on every visit at every width, its show
 * icon in its place and the canvas search in the zoom bar; shown, the zoom bar holds no search. In a window too narrow for a part
 * to fit beside the list, a part pressed there hides the list again; so it does where the whole layout is too wide for the area
 * right of the list even at the smallest zoom, where Fit Everything also hides a list shown by hand.
 */
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => undefined }) }));
(globalThis as { React?: typeof React }).React = React;
const { CanvasView } = await import("../canvas-view");

const manifest = (cell: { w: number; h: number; hash: string }): SystemManifest => ({
  builtAt: "x",
  sets: ["button", "badge"].map((id) => ({
    id,
    name: id,
    group: id === "button" ? "Buttons" : "Badges",
    source: `components/ui/${id}.tsx`,
    blocks: [{ id: "b", title: "States", rows: [{ id: "r", label: "Default" }], columns: [{ id: "c", label: "Default" }], cells: { "b/r/c": cell } }],
  })),
});
const SMALL = manifest({ w: 80, h: 32, hash: "x" });
/* A part 12000px wide: about 500px on screen at the smallest zoom, wider than the area right of the list at 640px. */
const WIDE = manifest({ w: 12000, h: 32, hash: "x" });
let served = SMALL;
const DECLARATION = { title: "Design System", system: true, flows: [] } as unknown as CanvasDeclaration;

/* The canvas's server, as far as this page asks it: the comments, the Design System manifest, no cleanup. */
const answer = (body: unknown) => Promise.resolve(new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } }));
const fakeServer = (url: string) => {
  if (url.includes("/api/design-canvas/comments")) return answer({ comments: [], waiting: {}, viewedAt: "2026-01-01T00:00:00.000Z" });
  if (url.includes("system=1")) return answer(served);
  if (url.includes("cleanup=1")) return answer({ items: [] });
  return Promise.resolve(new Response("Not found", { status: 404 }));
};

describe("the side list on the canvas", () => {
  let host: HTMLDivElement;
  let root: Root;
  const width = window.innerWidth;
  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    vi.stubGlobal("fetch", vi.fn((input: RequestInfo | URL) => fakeServer(String(input))));
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
    Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
    served = SMALL;
  });

  const open = async (innerWidth: number) => {
    Object.defineProperty(window, "innerWidth", { configurable: true, value: innerWidth });
    await act(async () => root.render(createElement(CanvasView, { declaration: DECLARATION, canvas: "design-system" })));
    /* The manifest arrives on the next ticks. */
    for (let i = 0; i < 5 && !host.querySelector("[data-canvas-outline], [data-canvas-outline-show]"); i += 1)
      await act(async () => new Promise((done) => setTimeout(done, 10)));
  };
  const zoombarSearch = () => host.querySelector("[data-canvas-zoombar] [data-canvas-search]");

  it("starts hidden, then swaps the zoom bar's search with the list", async () => {
    await open(1440);
    expect(host.querySelector('[data-canvas-outline][data-open="true"]')).toBeNull();
    expect(host.querySelector("[data-canvas-outline-show]")).not.toBeNull();
    expect(zoombarSearch()).not.toBeNull();
    await act(async () => (host.querySelector("[data-canvas-outline-show]") as HTMLButtonElement).click());
    expect(host.querySelector("[data-canvas-outline]")).not.toBeNull();
    expect(zoombarSearch()).toBeNull();
    await act(async () => (host.querySelector("[data-canvas-outline-hide]") as HTMLButtonElement).click());
    expect(zoombarSearch()).not.toBeNull();
  });

  it("starts hidden at phone width, and a part pressed there hides the list again", async () => {
    await open(390);
    expect(host.querySelector('[data-canvas-outline][data-open="true"]')).toBeNull();
    expect(host.querySelector("[data-canvas-outline-show]")).not.toBeNull();
    expect(zoombarSearch()).not.toBeNull();
    await act(async () => (host.querySelector("[data-canvas-outline-show]") as HTMLButtonElement).click());
    expect(host.querySelector("[data-canvas-outline-part]")).not.toBeNull();
    await act(async () => (host.querySelector('[data-canvas-outline-part="badge"]') as HTMLButtonElement).click());
    expect(host.querySelector("[data-canvas-outline-show]")).not.toBeNull();
    expect(zoombarSearch()).not.toBeNull();
  });

  it("starts hidden where a part fits beside the list but the whole layout does not, even at the smallest zoom", async () => {
    served = WIDE;
    await open(640);
    expect(host.querySelector('[data-canvas-outline][data-open="true"]')).toBeNull();
    expect(host.querySelector("[data-canvas-outline-show]")).not.toBeNull();
    expect(zoombarSearch()).not.toBeNull();
  });

  it("hides the list shown by hand there when Fit Everything is pressed, so the fit never lands under it", async () => {
    served = WIDE;
    await open(640);
    await act(async () => (host.querySelector("[data-canvas-outline-show]") as HTMLButtonElement).click());
    expect(host.querySelector("[data-canvas-outline-show]")).toBeNull();
    expect(zoombarSearch()).toBeNull();
    await act(async () => (host.querySelector('button[title="Fit everything"]') as HTMLButtonElement).click());
    expect(host.querySelector('[data-canvas-outline][data-open="true"]')).toBeNull();
    expect(host.querySelector("[data-canvas-outline-show]")).not.toBeNull();
    expect(zoombarSearch()).not.toBeNull();
  });

  it("keeps the wide layout's list shown by hand where the area right of it holds the layout", async () => {
    served = WIDE;
    await open(1024);
    expect(host.querySelector('[data-canvas-outline][data-open="true"]')).toBeNull();
    await act(async () => (host.querySelector("[data-canvas-outline-show]") as HTMLButtonElement).click());
    /* It opens over the next frames (`useOpenState`). */
    await act(async () => new Promise((done) => setTimeout(done, 50)));
    expect(host.querySelector('[data-canvas-outline][data-open="true"]')).not.toBeNull();
    expect(zoombarSearch()).toBeNull();
    /* Fit Everything leaves a list the layout fits beside where it is. */
    await act(async () => (host.querySelector('button[title="Fit everything"]') as HTMLButtonElement).click());
    expect(host.querySelector('[data-canvas-outline][data-open="true"]')).not.toBeNull();
  });

  it("starts a small layout's list hidden at a narrow width too", async () => {
    await open(640);
    expect(host.querySelector('[data-canvas-outline][data-open="true"]')).toBeNull();
    expect(zoombarSearch()).not.toBeNull();
  });
});
