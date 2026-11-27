// @vitest-environment jsdom
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { CanvasDeclaration, CanvasScreen } from "../types";

/**
 * One selection of a flow on User Flows, three ways in: the highlighted control (a ring, with the highlights on), the arrow's
 * line and the arrow's label. A second press on the same one clears it, another one switches to it, a drag that starts on an
 * arrow still pans, and while a comment is being drawn none of it takes a press. The selected arrow's label fills with the
 * highlight's violet. Labels are reachable by the keyboard, named "Highlight <label>".
 */
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => undefined }) }));
(globalThis as { React?: typeof React }).React = React;
const { CanvasView } = await import("../canvas-view");
const { afterSwitch } = await import("./switch-settles");
const { flowEnds, flowKeys } = await import("../canvas-edges");

const screen = (id: string) => ({ id, label: id, route: `/${id}`, kind: "Pages" }) as CanvasScreen;
/* Two arrows leave `list` from one control (a menu row and its branch), one crosses columns the long way (`list` to `done`), and a
   back arrow returns from `edit` to `list`. */
const DECLARATION = {
  title: "Trips",
  note: "n",
  viewport: { w: 1440, h: 900 },
  frameScale: 0.8,
  flows: [
    {
      id: "f",
      title: "Flow",
      screens: [screen("list"), screen("detail"), screen("empty"), screen("edit"), screen("done")],
      edges: [
        { from: "list", to: "detail", label: "Opens a trip", origin: "Open" },
        { from: "list", to: "empty", label: "No trips", kind: "branch", origin: "Open" },
        { from: "detail", to: "edit", label: "Presses Edit", origin: "Edit" },
        { from: "edit", to: "done", label: "Saves" },
        { from: "list", to: "done", label: "Archives all", kind: "branch" },
        { from: "edit", to: "list", label: "Goes back", kind: "branch" },
      ],
    },
  ],
} as unknown as CanvasDeclaration;
const shot = (screenId: string, origins: Array<{ to: string; origin: string }> = []) => ({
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
  origins: origins.map((one) => ({ ...one, x: 100, y: 100, w: 200, h: 60 })),
});
const SHOTS = [
  shot("list", [
    { to: "detail", origin: "Open" },
    { to: "empty", origin: "Open" },
  ]),
  shot("detail", [{ to: "edit", origin: "Edit" }]),
  shot("empty"),
  shot("edit"),
  shot("done"),
];
const answer = (body: unknown) => new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
/** The contrast of white text on a CSS color given as `hsl(h s% l%)` or `rgb(r, g, b)`, by the WCAG formula. */
function contrastWithWhite(color: string): number {
  let rgb: number[];
  const hsl = /hsl\(\s*([\d.]+)[\s,]+([\d.]+)%[\s,]+([\d.]+)%/.exec(color);
  if (hsl) {
    const [h, s, l] = [Number(hsl[1]), Number(hsl[2]) / 100, Number(hsl[3]) / 100];
    const a = s * Math.min(l, 1 - l);
    const f = (n: number) => {
      const k = (n + h / 30) % 12;
      return l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    };
    rgb = [f(0), f(8), f(4)].map((v) => Math.round(v * 255));
  } else rgb = (/rgba?\(([^)]+)\)/.exec(color)?.[1] ?? "0,0,0").split(",").slice(0, 3).map((v) => Number(v.trim()));
  const linear = rgb.map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
  const luminance = 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
  return 1.05 / (luminance + 0.05);
}

describe("the flow keys", () => {
  it("are one per arrow, a later arrow between the same two screens numbered, and give back the screens they join", () => {
    expect(flowKeys([{ from: "a", to: "b" }, { from: "a", to: "c" }, { from: "a", to: "b" }])).toEqual(["a->b", "a->c", "a->b#2"]);
    expect(flowEnds("a->b#2")).toEqual({ from: "a", to: "b" });
    expect(flowEnds("nothing")).toBeNull();
  });
});

describe("selecting a flow", () => {
  let host: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("/api/design-canvas/comments")) return Promise.resolve(answer({ comments: [], waiting: {}, viewedAt: "2026-01-01T00:00:00.000Z" }));
        if (url.includes("/api/design-canvas/shots") && !url.includes("system=1") && !url.includes("cleanup=1")) return Promise.resolve(answer({ shots: SHOTS }));
        return Promise.resolve(new Response("Not found", { status: 404 }));
      }),
    );
    /* jsdom has no pointer capture; the canvas surface asks for it on every press. */
    if (!HTMLElement.prototype.setPointerCapture) {
      HTMLElement.prototype.setPointerCapture = () => undefined;
      HTMLElement.prototype.releasePointerCapture = () => undefined;
    }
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
    await afterSwitch(host);
  };
  const button = (name: string) => [...host.querySelectorAll("button")].find((one) => one.textContent === name || one.getAttribute("aria-label") === name) as HTMLButtonElement;
  const open = async () => {
    await act(async () => root.render(createElement(CanvasView, { declaration: DECLARATION, canvas: "trips" })));
    await settle();
    await act(async () => button("User Flows").click());
    await settle();
  };
  /** A press as the pointer makes it: down on the element, up where it ends (on the surface, which captured it). */
  const press = async (target: Element, move = 0) => {
    await act(async () => {
      target.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, cancelable: true, clientX: 200, clientY: 200, button: 0 }));
    });
    const surface = host.querySelector("[data-canvas-surface]")!;
    if (move) {
      await act(async () => {
        surface.dispatchEvent(new MouseEvent("pointermove", { bubbles: true, clientX: 200 + move, clientY: 200 }));
      });
      /* Held still before the release, so the pan ends where the pointer stopped, with no throw. */
      await wait(120);
    }
    await act(async () => {
      surface.dispatchEvent(new MouseEvent("pointerup", { bubbles: true, clientX: 200 + move, clientY: 200 }));
    });
    await settle();
  };
  const label = (key: string) => host.querySelector(`[data-canvas-edge-label][data-canvas-flow="${key}"]`) as HTMLElement;
  const line = (key: string) => host.querySelector(`[data-canvas-edge-hit][data-canvas-flow="${key}"]`) as SVGPathElement;
  const ring = (key: string) => host.querySelector(`[data-canvas-origin][data-canvas-flow="${key}"]`) as HTMLElement;
  const selected = () => [...host.querySelectorAll("[data-canvas-edge-label][data-canvas-edge-selected]")].map((one) => one.getAttribute("data-canvas-flow"));
  const dimmedFrames = () => [...host.querySelectorAll("[data-canvas-dimmed] [data-canvas-screen]")].map((one) => one.getAttribute("data-canvas-screen")).sort();

  it("by the arrow's label: its label fills with the violet, a second press clears it, another label switches", async () => {
    await open();
    await press(label("detail->edit"));
    expect(selected()).toEqual(["detail->edit"]);
    const badge = label("detail->edit");
    expect(badge.style.background).not.toBe("");
    /* White text on the violet fill reads at 4.5 to 1 or better (WCAG AA for text). */
    expect(contrastWithWhite(badge.style.background)).toBeGreaterThanOrEqual(4.5);
    expect(badge.className).toContain("border-transparent");
    expect(badge.className).toContain("text-white");
    /* The two screens it joins stay, the rest steps back. */
    expect(dimmedFrames()).toEqual(["done", "empty", "list"]);
    await press(label("detail->edit"));
    expect(selected()).toEqual([]);
    expect(dimmedFrames()).toEqual([]);
    await press(label("detail->edit"));
    await press(label("edit->done"));
    expect(selected()).toEqual(["edit->done"]);
  });

  it("by the arrow's line, the long way and the arc back included, and the same arrow's label shows it", async () => {
    await open();
    for (const key of ["list->detail", "list->done", "edit->list"]) {
      await press(line(key));
      expect(selected()).toEqual([key]);
    }
    await press(line("edit->list"));
    expect(selected()).toEqual([]);
  });

  it("by its control, with the highlights on; the same control again clears, even where it starts two arrows", async () => {
    await open();
    await act(async () => button("Show where each press happens").click());
    await settle();
    await press(ring("detail->edit"));
    expect(selected()).toEqual(["detail->edit"]);
    await press(ring("detail->edit"));
    expect(selected()).toEqual([]);
    /* One control, two arrows: the ring on top selects its arrow; the line selects the other; the control again clears either. */
    const top = [...host.querySelectorAll('[data-canvas-origin-spec="Open"]')].at(-1)!;
    await press(top);
    expect(selected()).toEqual(["list->empty"]);
    await press(line("list->detail"));
    expect(selected()).toEqual(["list->detail"]);
    await press(top);
    expect(selected()).toEqual([]);
    /* Three ways, one selection: the control selects, the label of the same arrow clears. */
    await press(ring("detail->edit"));
    await press(label("detail->edit"));
    expect(selected()).toEqual([]);
  });

  it("clears on a press on the open canvas, and a drag that starts on an arrow pans instead of selecting", async () => {
    await open();
    await press(label("detail->edit"));
    await press(host.querySelector("[data-canvas-surface]")!);
    expect(selected()).toEqual([]);
    const camera = () => (window as unknown as { __devCanvas: { read: () => { x: number; y: number; z: number } } }).__devCanvas.read();
    const before = camera().x;
    await press(line("detail->edit"), 80);
    expect(selected()).toEqual([]);
    /* The canvas moved with the pointer (an opening glide may still be settling, so not to the pixel). */
    expect(camera().x - before).toBeGreaterThan(70);
  });

  it("is keyboard reachable: each label is a named button that takes focus, Enter selects and Enter again clears", async () => {
    await open();
    const badge = label("list->detail");
    expect(badge.getAttribute("role")).toBe("button");
    expect(badge.tabIndex).toBe(0);
    expect(badge.getAttribute("aria-label")).toBe("Highlight Opens a trip");
    expect(badge.className).toContain("focus-visible:outline");
    await act(async () => badge.focus());
    expect(document.activeElement).toBe(badge);
    await act(async () => void badge.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
    expect(selected()).toEqual(["list->detail"]);
    expect(badge.getAttribute("aria-pressed")).toBe("true");
    await act(async () => void badge.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true })));
    expect(selected()).toEqual([]);
    /* Assistive technology's press is a click with no pointer behind it. */
    await act(async () => badge.click());
    expect(selected()).toEqual(["list->detail"]);
  });

  it("takes no press while a comment is being drawn, as the control does not", async () => {
    await open();
    await act(async () => button("Show where each press happens").click());
    await settle();
    const comment = [...host.querySelectorAll("button[aria-pressed]")].find((one) => /comment/i.test(one.getAttribute("title") ?? "") || /comment/i.test(one.getAttribute("aria-label") ?? "")) as HTMLButtonElement;
    await act(async () => comment.click());
    await settle();
    const badge = host.querySelector('[data-canvas-edge-label="detail->edit"]') as HTMLElement;
    expect(badge.className).toContain("pointer-events-none");
    expect(badge.getAttribute("role")).toBeNull();
    expect(badge.hasAttribute("tabindex")).toBe(false);
    expect(host.querySelector("[data-canvas-edge-hit]")).toBeNull();
    expect(host.querySelector("[data-canvas-origin]")?.className).toContain("pointer-events-none");
    await press(badge);
    expect(host.querySelector("[data-canvas-edge-label][data-canvas-edge-selected]")).toBeNull();
  });

  it("draws the press areas under the frames, so a press on a frame is the frame's", async () => {
    await open();
    const world = host.querySelector("[data-canvas-world]")!;
    const order = [...world.querySelectorAll("[data-canvas-edge-hit], [data-canvas-screen]")].map((one) => (one.hasAttribute("data-canvas-edge-hit") ? "hit" : "frame"));
    expect(order.indexOf("frame")).toBeGreaterThan(order.lastIndexOf("hit"));
    /* Wide enough to hit at any zoom, never wider than 90 world pixels. */
    expect(line("list->detail").style.strokeWidth).toContain("90px");
    expect(line("list->detail").style.pointerEvents).toBe("stroke");
  });
});
