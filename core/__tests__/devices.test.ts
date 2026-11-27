// @vitest-environment jsdom
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { type CanvasDeclaration, type CanvasScreen, devicesOf, TABLET_VIEWPORT, twinsByDevice, viewportFor } from "../types";

/**
 * The three devices: a tablet's size comes from the declaration's `devices.tablet`, else an iPad held landscape, and a tablet
 * screen in the other orientation gives its own `viewport`. Twins are read both ways and through a shared twin, so a frame offers
 * one jump per other device, in the switch's order.
 */
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => undefined }) }));
(globalThis as { React?: typeof React }).React = React;
const { CanvasView } = await import("../canvas-view");
const { afterSwitch } = await import("./switch-settles");

const screen = (id: string, extra: Partial<CanvasScreen> = {}) => ({ id, label: id, route: `/${id}`, kind: "Pages", ...extra }) as CanvasScreen;
const declare = (screens: CanvasScreen[], extra: Partial<CanvasDeclaration> = {}) =>
  ({ title: "Trips", note: "n", viewport: { w: 1440, h: 900 }, frameScale: 0.8, flows: [{ id: "f", title: "Flow", screens, edges: [] }], ...extra }) as unknown as CanvasDeclaration;

describe("a tablet's size", () => {
  it("is an iPad held landscape unless the canvas names one, and a screen in the other orientation gives its own", () => {
    const board = screen("board", { device: "tablet" });
    const upright = screen("board-upright", { device: "tablet", viewport: { w: 768, h: 1024 } });
    const plain = declare([board, upright]);
    expect(TABLET_VIEWPORT).toEqual({ w: 1024, h: 768 });
    expect(viewportFor(board, plain)).toEqual({ w: 1024, h: 768 });
    expect(viewportFor(upright, plain)).toEqual({ w: 768, h: 1024 });
    const sized = declare([board, upright], { devices: { tablet: { w: 1180, h: 820 } } });
    expect(viewportFor(board, sized)).toEqual({ w: 1180, h: 820 });
    expect(viewportFor(upright, sized)).toEqual({ w: 768, h: 1024 });
    /* The desktop and the phone are as before: the canvas's viewport, and the phone's declared size. */
    expect(viewportFor(screen("home"), sized)).toEqual({ w: 1440, h: 900 });
    expect(viewportFor(screen("home-phone", { device: "phone" }), declare([], { devices: { phone: { w: 390, h: 844 } } }))).toEqual({ w: 390, h: 844 });
  });

  it("lists the devices a canvas holds in the switch's order, desktop, tablet, phone", () => {
    expect(devicesOf(declare([screen("p", { device: "phone" }), screen("t", { device: "tablet" }), screen("d")]))).toEqual(["desktop", "tablet", "phone"]);
    expect(devicesOf(declare([screen("p", { device: "phone" }), screen("t", { device: "tablet" })]))).toEqual(["tablet", "phone"]);
  });
});

describe("twins on three devices", () => {
  const ids = (map: Map<string, CanvasScreen[]>, id: string) => (map.get(id) ?? []).map((one) => one.id);

  it("reads a twin both ways and through the screen two others name, one per other device, in the switch's order", () => {
    const twins = twinsByDevice([
      screen("home"),
      screen("home--phone", { device: "phone", twin: "home" }),
      screen("home--tablet", { device: "tablet", twin: "home" }),
      screen("about"),
    ]);
    expect(ids(twins, "home")).toEqual(["home--tablet", "home--phone"]);
    expect(ids(twins, "home--phone")).toEqual(["home", "home--tablet"]);
    expect(ids(twins, "home--tablet")).toEqual(["home", "home--phone"]);
    expect(twins.has("about")).toBe(false);
  });

  it("keeps each side's own word when two sides disagree, and never offers a twin on the screen's own device", () => {
    const twins = twinsByDevice([
      screen("a"),
      screen("b"),
      screen("a--phone", { device: "phone", twin: "b" }),
      screen("a-again", { twin: "a--phone" }),
    ]);
    /* The phone named b; a-again names the phone, which does not make it the phone's desktop twin. */
    expect(ids(twins, "a--phone")).toEqual(["b"]);
    expect(ids(twins, "a-again")).toEqual(["a--phone"]);
    expect(ids(twins, "b")).toEqual(["a--phone"]);
  });
});

describe("the jumps under a frame", () => {
  let host: HTMLDivElement;
  let root: Root;
  const answer = (body: unknown) => Promise.resolve(new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } }));
  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL) =>
        String(input).includes("/api/design-canvas/comments")
          ? answer({ comments: [], waiting: {}, viewedAt: "2026-01-01T00:00:00.000Z" })
          : Promise.resolve(new Response("Not found", { status: 404 })),
      ),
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

  it("offers Show on tablet and Show on phone from the desktop frame, and the tablet's jump switches device", async () => {
    const declaration = declare([
      screen("home"),
      screen("home--tablet", { device: "tablet", twin: "home" }),
      screen("home--phone", { device: "phone", twin: "home" }),
    ]);
    await act(async () => root.render(createElement(CanvasView, { declaration, canvas: "trips" })));
    for (let i = 0; i < 5; i += 1) await act(async () => new Promise((done) => setTimeout(done, 10)));
    const jumps = () => [...host.querySelectorAll('[data-canvas-screen="home"] [data-canvas-twin]')].map((one) => one.getAttribute("data-canvas-twin"));
    expect(jumps()).toEqual(["tablet", "phone"]);
    await act(async () => (host.querySelector('[data-canvas-screen="home"] [data-canvas-twin="tablet"]') as HTMLButtonElement).click());
    await afterSwitch(host);
    expect(host.querySelector('[data-canvas-device="tablet"]')?.getAttribute("aria-pressed")).toBe("true");
    expect([...host.querySelectorAll('[data-canvas-screen="home--tablet"] [data-canvas-twin]')].map((one) => one.getAttribute("data-canvas-twin"))).toEqual(["desktop", "phone"]);
  });
});
