// @vitest-environment jsdom
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { CanvasDeclaration, CanvasScreen } from "../types";

/**
 * A tab or device switch fades the content out, changes the view under the stage-colored veil with the camera placed on the new
 * layout (no glide), and fades the content back in; with reduced motion it swaps at once. A frame whose picture is still loading
 * shows its skeleton from its first paint, and a picture that arrives while its frame is still entering lands without a fade of
 * its own.
 */
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => undefined }) }));
(globalThis as { React?: typeof React }).React = React;
const { CanvasView } = await import("../canvas-view");
const { settled, until } = await import("./switch-settles");

const screen = (id: string, extra: Partial<CanvasScreen> = {}) => ({ id, label: id, route: `/${id}`, kind: "Pages", ...extra }) as CanvasScreen;
const DECLARATION = {
  title: "Trips",
  note: "n",
  viewport: { w: 1440, h: 900 },
  devices: { phone: { w: 390, h: 844 } },
  frameScale: 0.8,
  flows: [
    { id: "f", title: "Flow", screens: [screen("home"), screen("list"), screen("detail")], edges: [{ from: "home", to: "list", label: "Opens" }] },
    { id: "p", title: "Phone", screens: [screen("p-home", { device: "phone" }), screen("p-list", { device: "phone" })], edges: [] },
  ],
} as unknown as CanvasDeclaration;
const IDS = ["home", "list", "detail", "p-home", "p-list"];
const SHOTS = IDS.map((screenId) => ({ screenId, url: `/${screenId}`, file: `${screenId}.png`, w: screenId.startsWith("p-") ? 390 : 1440, h: screenId.startsWith("p-") ? 844 : 900, bytes: 1, capturedAt: "2026-11-10T10:00:00.000Z", claims: [], stable: true, tries: 1, hash: screenId }));

describe("a switch and a loading frame", () => {
  let host: HTMLDivElement;
  let root: Root;
  let held: boolean;
  let queue: FrameRequestCallback[];
  const answer = (body: unknown) => new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
  const runFrame = () => {
    const due = queue;
    queue = [];
    for (const callback of due) callback(performance.now());
  };
  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    held = false;
    queue = [];
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
      queue.push(callback);
      if (!held) setTimeout(() => runFrame(), 16);
      return queue.length;
    });
    vi.stubGlobal("cancelAnimationFrame", () => undefined);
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
  const wait = (ms: number) => act(async () => new Promise((done) => setTimeout(done, ms)));
  const settle = async () => {
    for (let i = 0; i < 6; i += 1) await wait(10);
  };
  const render = async () => {
    await act(async () => root.render(createElement(CanvasView, { declaration: DECLARATION, canvas: "trips" })));
    /* Drawn, placed and at rest, however slow the machine is. */
    await until(() => host.querySelector("[data-canvas-world] figure[data-canvas-screen]"));
    await settled(host);
  };
  const shown = () => [...host.querySelectorAll("[data-canvas-world] figure[data-canvas-screen]")].map((one) => one.getAttribute("data-canvas-screen"));
  const veil = () => host.querySelector("[data-canvas-veil]");
  const camera = () => (host.querySelector("[data-canvas-world]") as HTMLElement).style.transform;
  /** The x, y and zoom of a camera transform, moving (`translate3d`) or at rest (`translate`). */
  const place = (transform: string) => {
    const at = /translate(?:3d)?\((-?[\d.e-]+)px, (-?[\d.e-]+)px/.exec(transform);
    const zoom = /scale\((-?[\d.e-]+)\)/.exec(transform);
    return [Number(at?.[1]), Number(at?.[2]), Number(zoom?.[1])];
  };
  const press = (selector: string) => act(async () => (host.querySelector(selector) as HTMLButtonElement).click());

  it("fades the old device out, places the camera on the new one under the veil, then fades it in", async () => {
    await render();
    expect(shown()).toContain("home");
    const before = camera();
    await press('[data-canvas-device="phone"]');
    /* The press: the veil comes up over the old content, which is still drawn. */
    expect(veil()).not.toBeNull();
    expect(shown()).toContain("home");

    /* Held frames: no glide can run. After the fade out the new device is drawn and the camera is already on it. */
    held = true;
    await until(() => shown().includes("p-home"));
    expect(shown()).toEqual(expect.arrayContaining(["p-home", "p-list"]));
    expect(shown()).not.toContain("home");
    const placed = camera();
    expect(placed).not.toBe(before);
    /* Frames resume: the veil goes, and the camera does not move. */
    held = false;
    for (let i = 0; i < 20 || (veil() && i < 600); i += 1) {
      await act(async () => runFrame());
      await wait(16);
      /* No move a person could see: within half a screen pixel, and a thousandth of the zoom. */
      const [x, y, z] = place(camera());
      const [px, py, pz] = place(placed);
      expect(Math.abs(x - px)).toBeLessThan(0.5);
      expect(Math.abs(y - py)).toBeLessThan(0.5);
      expect(Math.abs(z - pz)).toBeLessThan(0.001);
    }
    expect(veil()).toBeNull();
  });

  it("paints the veil before any render: the press changes nothing else until a frame has passed", async () => {
    await render();
    held = true;
    const pressed = () => host.querySelector('[data-canvas-device][aria-pressed="true"]')?.getAttribute("data-canvas-device");
    const was = pressed();
    await press('[data-canvas-device="phone"]');
    /* Frames held: the veil is up and nothing has rendered yet, not even the pressed device. */
    expect(veil()).not.toBeNull();
    expect(pressed()).toBe(was);
    expect(shown()).toContain("home");
    held = false;
    await act(async () => runFrame());
    await until(() => shown().includes("p-home"));
    await settled(host);
    expect(pressed()).toBe("phone");
    expect(veil()).toBeNull();
  });

  it("swaps at once with reduced motion", async () => {
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: query.includes("reduce"), media: query, addEventListener() {}, removeEventListener() {} }));
    await render();
    await press('[data-canvas-device="phone"]');
    expect(veil()).toBeNull();
    expect(shown()).toEqual(expect.arrayContaining(["p-home", "p-list"]));
  });

  it("draws a loading frame's skeleton from its first paint, and lands an early picture with its frame", async () => {
    await render();
    /* The page's clock stands still from the press, so "while the frame is entering" holds however slow this machine is. */
    const clock = vi.spyOn(performance, "now").mockReturnValue(performance.now());
    await press('[data-canvas-device="phone"]');
    await until(() => host.querySelector('[data-canvas-screen="p-home"] img[data-canvas-shot]'));
    const frame = host.querySelector('[data-canvas-screen="p-home"]')!;
    const image = frame.querySelector("img[data-canvas-shot]") as HTMLImageElement;
    /* jsdom never loads the picture: the skeleton stands in, shown, not waiting out a delay. */
    const skeleton = image.parentElement!.querySelector("[aria-hidden]") as HTMLElement;
    expect(skeleton).toBeTruthy();
    expect(skeleton.style.opacity).not.toBe("0");
    expect(skeleton.getAttribute("style") ?? "").not.toContain("canvas-late");
    /* The picture arrives while the frame is entering: no fade of its own. */
    await act(async () => void image.dispatchEvent(new Event("load")));
    clock.mockRestore();
    expect(image.className).toContain("opacity-100");
    expect(image.className).toContain("transition-none");
  });
});
