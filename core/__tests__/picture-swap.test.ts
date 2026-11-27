// @vitest-environment jsdom
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { CanvasDeclaration, CanvasScreen } from "../types";

/**
 * A frame that already shows a picture keeps it on screen while its sharper copy loads: the swap from the small copy to the full
 * picture (a zoom in, a comment opened close up) never shows the placeholder, and the old picture stays under the new one until
 * the new one is drawn whole, so nothing fades from the empty ground.
 */
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => undefined }) }));
(globalThis as { React?: typeof React }).React = React;
const { CanvasView } = await import("../canvas-view");
const { until } = await import("./switch-settles");

const screen = (id: string) => ({ id, label: id, route: `/${id}`, kind: "Pages" }) as CanvasScreen;
const DECLARATION = { title: "Trips", note: "n", viewport: { w: 1440, h: 900 }, frameScale: 0.8, flows: [{ id: "f", title: "Flow", screens: [screen("home")], edges: [] }] } as unknown as CanvasDeclaration;
const SHOTS = [{ screenId: "home", url: "/home", file: "home.png", w: 1440, h: 900, small: { w: 360, h: 225 }, bytes: 1, capturedAt: "2026-11-10T10:00:00.000Z", claims: [], stable: true, tries: 1, hash: "h1" }];

describe("a frame's picture through a swap to its sharper copy", () => {
  let host: HTMLDivElement;
  let root: Root;
  const answer = (body: unknown) => new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("replies=1")) return answer({ replies: [] });
        if (url.includes("/api/design-canvas/comments")) return answer({ comments: [], waiting: {}, viewedAt: "2026-11-10T08:00:00.000Z" });
        if (url.includes("/api/design-canvas/shots") && !url.includes("system=1") && !url.includes("cleanup=1")) return answer({ shots: SHOTS });
        return new Response("Not found", { status: 404 });
      }),
    );
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  });
  const frame = () => host.querySelector('[data-canvas-screen="home"]') as HTMLElement;
  const picture = () => frame()?.querySelector("img[data-canvas-shot]") as HTMLImageElement | null;
  const backdrop = () => frame()?.querySelector("img[aria-hidden]:not([data-canvas-shot])") as HTMLImageElement | null;
  const placeholder = () => frame()?.querySelector('div[style*="canvas-pulse"]');
  /** What a person sees of the frame now: the picture whole, the old one under a new one, or the frame without a whole picture. */
  const seen = () => {
    const image = picture();
    if (placeholder()) return "placeholder";
    const shown = Boolean(image?.className.includes("opacity-100"));
    /* Anything but no transition at all fades: the canvas's one duration is set inline on the picture. */
    const fading = !image?.className.includes("transition-none");
    if (backdrop()) return "old under new";
    return shown && !fading ? "picture" : shown ? "picture fading in from the ground" : "no picture";
  };

  it("keeps the small copy on screen until the full picture is drawn, and never shows the placeholder", async () => {
    await act(async () => root.render(createElement(CanvasView, { declaration: DECLARATION, canvas: "trips" })));
    await until(() => picture()?.src.includes("size=small"));
    await act(async () => void picture()!.dispatchEvent(new Event("load")));
    await act(async () => new Promise((done) => setTimeout(done, 400)));
    expect(seen()).toBe("picture");

    /* Close up: the frame asks for its full picture. */
    await act(async () => (window as unknown as { __devCanvas: { zoomBy: (f: number) => void } }).__devCanvas.zoomBy(30));
    const states = new Set<string>();
    await until(() => {
      states.add(seen());
      return picture() && !picture()!.src.includes("size=small");
    });
    for (let i = 0; i < 10; i += 1) {
      states.add(seen());
      await act(async () => new Promise((done) => setTimeout(done, 16)));
    }
    /* The full picture arrives. */
    await act(async () => void picture()!.dispatchEvent(new Event("load")));
    for (let i = 0; i < 20; i += 1) {
      states.add(seen());
      await act(async () => new Promise((done) => setTimeout(done, 16)));
    }
    expect([...states].filter((one) => one === "placeholder" || one === "picture fading in from the ground" || one === "no picture")).toEqual([]);
    expect(seen()).toBe("picture");
    expect(picture()!.src.includes("size=small")).toBe(false);
  });
});
