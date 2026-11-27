// @vitest-environment jsdom
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/* JSX compiles to `React.createElement` with nothing configured, so the layer is loaded once React is global. */
(globalThis as { React?: typeof React }).React = React;
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import type { CanvasComment } from "../types";

const { CommentLayer } = await import("../canvas-comments");

const comment = (): CanvasComment => ({
  id: "c5",
  flowId: "f",
  screenId: "home",
  label: "Home",
  route: "/",
  state: null,
  region: { xPct: 10, yPct: 10, wPct: 20, hPct: 20 },
  image: "design-canvas/comments/t/c5.png",
  note: "Still too close to the field above",
  createdAt: "2026-11-01T10:00:00.000Z",
  history: [{ note: "Give the buttons some space from the form", at: "2026-11-02T10:00:00.000Z" }],
});

/**
 * The open note box is placed between the top bars and the bottom limit when it opens. It also grows while open: another
 * round's tab shown, an answer shown. Each time it changes height it is placed again, so its buttons never end under the
 * window's edge or the review row.
 */
describe("an open note box that grows stays whole on screen", () => {
  let host: HTMLDivElement;
  let root: Root;
  /* What the browser would lay out, here by hand: the frame's picture area at 100..900, the box's height by what it shows. */
  const AREA = { top: 100, height: 800 };
  const FOLDED = 200;
  const EXPANDED = 500;
  const observers: Array<{ fire: () => void; watching: Element[] }> = [];

  beforeEach(() => {
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    observers.length = 0;
    vi.stubGlobal(
      "ResizeObserver",
      class {
        watching: Element[] = [];
        constructor(private callback: ResizeObserverCallback) {
          observers.push({ fire: () => this.callback([], this as unknown as ResizeObserver), watching: this.watching });
        }
        observe(element: Element) {
          this.watching.push(element);
        }
        unobserve(element: Element) {
          this.watching.splice(this.watching.indexOf(element), 1);
        }
        disconnect() {
          this.watching.length = 0;
        }
      },
    );
    vi.spyOn(HTMLElement.prototype, "offsetParent", "get").mockImplementation(function (this: HTMLElement) {
      return this.parentElement;
    });
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      if (this.hasAttribute("data-canvas-pin-open")) {
        const height = this.querySelector('[data-canvas-round-tab="1"][aria-selected="true"]') ? EXPANDED : FOLDED;
        return { top: 0, bottom: height, left: 0, right: 300, width: 300, height, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
      }
      return { top: AREA.top, bottom: AREA.top + AREA.height, left: 0, right: 1000, width: 1000, height: AREA.height, x: 0, y: AREA.top, toJSON: () => ({}) } as DOMRect;
    });
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  const render = () =>
    act(() =>
      root.render(
        createElement(CommentLayer, {
          w: 1000,
          h: 800,
          picture: null,
          target: { screenId: "home", groupId: "f" },
          pins: [{ comment: comment(), n: 5 }],
          nextNumber: 6,
          commenting: false,
          onSave: async () => {},
          onDeletePin: () => {},
          onEditPin: async () => {},
          onFeedback: async () => {},
          openPin: "c5",
          onOpenPin: () => {},
        }),
      ),
    );

  /** The box's top and bottom on screen, from where it hangs (below or above its region) and how far it was moved. */
  const placed = () => {
    const box = host.querySelector<HTMLElement>("[data-canvas-pin-open]")!;
    const height = box.getBoundingClientRect().height;
    /* The move down is the second of the box's two moves (across, down). */
    const nudge = Number([...box.style.transform.matchAll(/calc\((-?[\d.]+)px/g)][1]?.[1] ?? "NaN");
    const regionTop = AREA.top + 0.1 * AREA.height;
    const anchorBottom = AREA.top + 0.3 * AREA.height;
    const top = (box.style.bottom ? regionTop - 12 - height : anchorBottom + 12) + nudge;
    return { top, bottom: top + height };
  };
  /* No bars or review row drawn here: the band is the window, 12 px in from each edge. */
  const band = () => ({ top: 12, bottom: window.innerHeight - 12 });

  it("is placed whole when it opens", () => {
    render();
    expect(placed().top).toBeGreaterThanOrEqual(band().top);
    expect(placed().bottom).toBeLessThanOrEqual(band().bottom);
  });

  it("is placed again when another round's tab shows a taller round, and stays whole", () => {
    render();
    act(() => host.querySelector<HTMLElement>('[data-canvas-round-tab="1"]')!.click());
    act(() => observers.forEach((one) => one.watching.length > 0 && one.fire()));
    expect(host.querySelector('[data-canvas-round-tab="1"]')?.getAttribute("aria-selected")).toBe("true");
    expect(placed().top).toBeGreaterThanOrEqual(band().top);
    expect(placed().bottom).toBeLessThanOrEqual(band().bottom);
  });
});
