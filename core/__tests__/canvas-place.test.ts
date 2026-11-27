// @vitest-environment jsdom
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { CanvasDeclaration, CanvasScreen } from "../types";

/**
 * The reviewer's place across a reload of the same browser tab (`canvas-place.tsx`): the tab, the device, the zoom and the point,
 * per canvas. Kept when the page is left; read on open; a link in the address wins; a tab or device that is gone, and storage
 * that is missing or refused, open as a new page does. The page's own refresh when the agent finished a round is in
 * agent-status.test.ts.
 */
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => undefined }) }));
(globalThis as { React?: typeof React }).React = React;
const { CanvasView } = await import("../canvas-view");
const { placeLands, readPlace, writePlace } = await import("../canvas-place");

const WINDOW = { w: 1440, h: 900 };
const screen = (id: string, extra: Partial<CanvasScreen> = {}) => ({ id, label: id, route: `/${id}`, kind: "Pages", ...extra }) as CanvasScreen;
const DECLARATION = {
  title: "Shop",
  note: "n",
  viewport: { w: 1440, h: 900 },
  devices: { phone: { w: 390, h: 844 } },
  frameScale: 0.8,
  flows: [
    {
      id: "buy",
      title: "Buying",
      screens: [screen("home"), screen("cart"), screen("home-phone", { device: "phone" })],
      edges: [{ from: "home", to: "cart", label: "Opens the cart" }],
    },
  ],
} as unknown as CanvasDeclaration;
const shot = (screenId: string, w = 1440, h = 900) => ({ screenId, url: `/${screenId}`, file: `${screenId}.webp`, w, h, bytes: 1, capturedAt: "x", claims: [], stable: true, tries: 1, hash: screenId });
const answer = (body: unknown) => new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
const fakeServer = async (input: RequestInfo | URL) => {
  const url = String(input);
  if (url.includes("/api/design-canvas/comments")) return answer({ comments: [], waiting: {}, viewedAt: "2026-11-10T08:00:00.000Z" });
  if (url.includes("/api/design-canvas/shots") && !url.includes("system=1") && !url.includes("cleanup=1")) return answer({ shots: [shot("home"), shot("cart"), shot("home-phone", 390, 844)] });
  return new Response("Not found", { status: 404 });
};

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  window.sessionStorage.clear();
  window.history.replaceState(null, "", "/design-canvas/shop");
  vi.stubGlobal("fetch", vi.fn(fakeServer));
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue({ x: 0, y: 0, left: 0, top: 0, width: WINDOW.w, height: WINDOW.h, right: WINDOW.w, bottom: WINDOW.h, toJSON: () => ({}) } as DOMRect);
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
const open = async () => {
  await act(async () => root.render(createElement(CanvasView, { declaration: DECLARATION, canvas: "shop" })));
  for (let i = 0; i < 8; i += 1) await wait(20);
  await wait(400);
};
type Dev = { view: () => string; read: () => { x: number; y: number; z: number } };
const dev = () => (window as unknown as { __devCanvas: Dev }).__devCanvas;
const deviceShown = () => host.querySelector('[data-canvas-device][aria-pressed="true"]')?.getAttribute("data-canvas-device") ?? null;

/* Each test opens the whole canvas, several times in one: slower than the default under a loaded machine. */
describe("the kept place", { timeout: 20_000 }, () => {
  it("reads back what was written, and nothing from storage that is refused or holds something else", () => {
    writePlace("shop", { view: "flows", device: "phone", cx: 10, cy: 20, z: 0.5 });
    expect(readPlace("shop")).toEqual({ view: "flows", device: "phone", cx: 10, cy: 20, z: 0.5 });
    expect(readPlace("other")).toBeNull();
    window.sessionStorage.setItem("design-canvas:place:shop", "{not json");
    expect(readPlace("shop")).toBeNull();
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("refused");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("refused");
    });
    expect(() => writePlace("shop", { view: "flows", device: "desktop", cx: 0, cy: 0, z: 1 })).not.toThrow();
    expect(readPlace("shop")).toBeNull();
  });

  it("lands only where the view still draws something", () => {
    const box = { x: 0, y: 0, w: 4000, h: 1000 };
    expect(placeLands({ cx: 2000, cy: 500, z: 0.5 }, box)).toBe(true);
    expect(placeLands({ cx: 90000, cy: 500, z: 0.5 }, box)).toBe(false);
    expect(placeLands({ cx: 2000, cy: 500, z: 0.5 }, { x: 0, y: 0, w: 0, h: 0 })).toBe(false);
  });

  it("opens a reload on the kept tab, device, zoom and point", async () => {
    writePlace("shop", { view: "flows", device: "desktop", cx: 700, cy: 400, z: 0.62 });
    await open();
    expect(dev().view()).toBe("flows");
    const at = dev().read();
    expect(at.z).toBeCloseTo(0.62, 5);
    expect(at.x).toBeCloseTo(WINDOW.w / 2 - 700 * 0.62, 3);
    expect(at.y).toBeCloseTo(WINDOW.h / 2 - 400 * 0.62, 3);
  });

  it("keeps the place when the page is left", async () => {
    writePlace("shop", { view: "flows", device: "desktop", cx: 700, cy: 400, z: 0.62 });
    await open();
    await act(async () => window.dispatchEvent(new Event("pagehide")));
    const kept = readPlace("shop")!;
    expect(kept.view).toBe("flows");
    expect(kept.z).toBeCloseTo(0.62, 5);
    expect(kept.cx).toBeCloseTo(700, 3);
  });

  it("opens as a new page does with nothing kept, with a link in the address, and on a tab that is gone", async () => {
    await open();
    const fresh = { view: dev().view(), at: dev().read() };
    expect(fresh.view).toBe("kinds");
    act(() => root.unmount());
    root = createRoot(host);

    writePlace("shop", { view: "system", device: "desktop", cx: 700, cy: 400, z: 0.62 });
    await open();
    expect(dev().view()).toBe("kinds");
    act(() => root.unmount());
    root = createRoot(host);

    writePlace("shop", { view: "flows", device: "desktop", cx: 700, cy: 400, z: 0.62 });
    window.history.replaceState(null, "", "/design-canvas/shop#kinds-screen-cart");
    await open();
    expect(dev().read().z).not.toBeCloseTo(0.62, 3);
  });

  it("opens on the kept device while it has screens", async () => {
    writePlace("shop", { view: "flows", device: "phone", cx: 200, cy: 400, z: 0.5 });
    await open();
    expect(deviceShown()).toBe("phone");
  });
});
