// @vitest-environment jsdom
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { FramePin } from "../canvas-comments";
import type { CanvasComment, CanvasScreen, CanvasShot } from "../types";

/**
 * Hold to see before, on one frame: a round icon button right after the original switch, drawn on a changed screen or a screen with
 * comments to review that has an earlier picture, in the switch's own look (held: the switch's on look); held with the pointer or
 * with Space and Enter, the current picture back on release; absent when there is no earlier picture, on a frame that is neither,
 * and while it shows its original screen.
 */
(globalThis as { React?: typeof React }).React = React;
const { CanvasFrame } = await import("../canvas-frame");

/* jsdom decodes no pictures: the earlier picture counts as fetched at once. */
beforeEach(() => {
  (HTMLImageElement.prototype as { decode?: () => Promise<void> }).decode = () => Promise.resolve();
});

const screen = { id: "home", label: "Home", route: "/home" } as CanvasScreen;
const shot = (extra: Partial<CanvasShot> & { previous?: unknown } = {}) =>
  ({ screenId: "home", url: "/home", file: "home.webp", w: 1440, h: 900, bytes: 1, capturedAt: "2026-11-10T10:00:00.000Z", claims: [], stable: true, tries: 1, hash: "now1", ...extra }) as CanvasShot;
const PREVIOUS = { hash: "was1", w: 1440, h: 1200 };
const comment = (extra: Partial<CanvasComment> = {}) =>
  ({ id: "c1", screenId: "home", region: { xPct: 10, yPct: 10, wPct: 20, hPct: 20 }, note: "Tighter", createdAt: "2026-11-10T09:00:00.000Z", ...extra }) as CanvasComment;

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const draw = async (props: {
  shot?: CanvasShot;
  isChanged?: boolean;
  pins?: FramePin[];
  openPin?: string | null;
  chromeW?: number;
  twins?: Array<{ device: "phone" | "tablet" | "desktop"; go: () => void }>;
  parts?: { items: Array<{ id: string; name: string }>; open: (id: string) => void };
}) => {
  await act(async () => {
    root.render(
      createElement(CanvasFrame, {
        canvas: "tasks",
        screen,
        groupId: "main",
        shot: props.shot ?? shot({ previous: PREVIOUS } as never),
        manifestLoaded: true,
        scale: 0.5,
        pins: props.pins ?? [],
        nextNumber: 2,
        showTitle: false,
        commenting: false,
        onSave: async () => undefined,
        onDeletePin: () => undefined,
        onEditPin: async () => undefined,
        onFeedback: async () => undefined,
        openPin: props.openPin ?? null,
        onOpenPin: () => undefined,
        isChanged: props.isChanged ?? true,
        ...(props.chromeW ? { chromeW: props.chromeW } : {}),
        ...(props.twins ? { twins: props.twins } : {}),
        ...(props.parts ? { parts: props.parts } : {}),
      }),
    );
  });
};
const frame = () => host.querySelector("figure") as HTMLElement;
const action = () => host.querySelector<HTMLButtonElement>("[data-canvas-hold]");
const clock = () => host.querySelector<HTMLButtonElement>("[data-canvas-today], [data-canvas-today-missing]");
const before = () => host.querySelector<HTMLImageElement>("[data-canvas-before] img");
const fire = async (target: EventTarget, type: string, init: Record<string, unknown> = {}) => {
  await act(async () => {
    const event = type.startsWith("key") ? new KeyboardEvent(type, { bubbles: true, cancelable: true, ...init }) : new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, ...init });
    target.dispatchEvent(event);
  });
};
/* React listens for pointer events; jsdom has no PointerEvent, so a MouseEvent carries the type. */
const hover = () => fire(frame(), "pointerover");
const press = () => fire(action()!, "pointerdown");

describe("hold to see before", () => {
  it("is drawn right after the original switch on a changed frame, an icon named and hinted with its words", async () => {
    await draw({});
    expect(action()).not.toBeNull();
    expect(action()!.textContent).toBe("");
    expect(action()!.querySelector("svg")).not.toBeNull();
    expect(action()!.getAttribute("aria-label")).toBe("Hold to see it before the last change: Home");
    /* The switch's own trigger, then the action's: next to each other in the row. */
    const row = frame().querySelector("[data-canvas-foot]")!;
    const order = [...row.querySelectorAll("[data-canvas-today], [data-canvas-today-missing], [data-canvas-hold], [data-canvas-open]")];
    expect(order.map((one) => (one.hasAttribute("data-canvas-hold") ? "hold" : one.hasAttribute("data-canvas-open") ? "open" : "clock"))).toEqual(["clock", "hold", "open"]);
  });

  it("looks like the original switch: outlined at rest, the switch's on look while held", async () => {
    await draw({});
    expect(action()!.className).toBe(clock()!.className);
    await press();
    expect(action()!.className).toContain("bg-white");
    expect(action()!.className).toContain("text-[hsl(180_15%_5.5%)]");
    await fire(window, "pointerup");
    expect(action()!.className).toBe(clock()!.className);
  });

  it("shows the earlier picture while held, at the current picture's scale, and the current one again on release", async () => {
    await draw({});
    await press();
    expect(frame().getAttribute("data-canvas-showing")).toBe("before");
    expect(before()!.getAttribute("src")).toBe("/api/design-canvas/shots?canvas=tasks&id=home&previous=was1");
    /* Drawn at the frame's scale (720 for 1440): a taller earlier page keeps its proportions, cut at the frame's foot. */
    expect(before()!.style.width).toBe("720px");
    expect(before()!.style.height).toBe("600px");
    expect(host.querySelector("[data-canvas-shot]")).not.toBeNull();
    await fire(window, "pointerup");
    expect(before()).toBeNull();
    expect(frame().getAttribute("data-canvas-showing")).toBeNull();
  });

  it("lets go when the pointer leaves the frame or the window loses focus", async () => {
    await draw({});
    await press();
    expect(before()).not.toBeNull();
    await fire(frame(), "pointerout", { relatedTarget: document.body });
    expect(before()).toBeNull();
    await press();
    expect(before()).not.toBeNull();
    await fire(window, "blur");
    expect(before()).toBeNull();
  });

  it("is held with Space or Enter from the keyboard, and let go on key up or blur", async () => {
    await draw({});
    const button = action()!;
    await act(async () => button.focus());
    await fire(button, "keydown", { key: " " });
    expect(before()).not.toBeNull();
    await fire(button, "keyup", { key: " " });
    expect(before()).toBeNull();
    await fire(button, "keydown", { key: "Enter" });
    expect(before()).not.toBeNull();
    await act(async () => button.blur());
    expect(before()).toBeNull();
  });

  it("is absent when the frame has no earlier picture: nothing drawn, no disabled action", async () => {
    await draw({ shot: shot() });
    expect(action()).toBeNull();
    expect(host.querySelector("button[disabled]")).toBeNull();
  });

  it("is absent on a frame that is neither changed nor carrying a comment to review", async () => {
    await draw({ isChanged: false, pins: [{ comment: comment(), n: 1 }] });
    expect(action()).toBeNull();
  });

  it("is offered on a frame with a comment to review, and keeps its outline drawn over the earlier picture", async () => {
    const worked = comment({ consumedAt: "2026-11-10T11:00:00.000Z" });
    await draw({ isChanged: false, pins: [{ comment: worked, n: 1 }] });
    await press();
    expect(before()).not.toBeNull();
    const box = before()!.closest("[data-canvas-before]")!.parentElement!;
    const pin = host.querySelector('[data-canvas-pin="c1"]')!;
    expect(box.compareDocumentPosition(pin) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("keeps the press away from the pan surface", async () => {
    await draw({});
    const outer = vi.fn();
    document.body.addEventListener("pointerdown", outer);
    await press();
    document.body.removeEventListener("pointerdown", outer);
    expect(outer).not.toHaveBeenCalled();
  });

  it("keeps its hint closed while held, and lets it show again once the pointer has left the frame", async () => {
    await draw({});
    const button = action()!;
    const hint = () => [...document.body.querySelectorAll("span")].some((one) => one.textContent === "Hold to see it before the last change" && !button.contains(one));
    await fire(button, "pointerover");
    await act(async () => new Promise((resolve) => setTimeout(resolve, 250)));
    expect(hint()).toBe(true);
    await fire(button, "pointerdown");
    await act(async () => new Promise((resolve) => setTimeout(resolve, 250)));
    expect(hint()).toBe(false);
    await fire(window, "pointerup");
    await act(async () => new Promise((resolve) => setTimeout(resolve, 250)));
    expect(hint()).toBe(false);
    await fire(frame(), "pointerout", { relatedTarget: document.body });
    await fire(action()!, "pointerover");
    await act(async () => new Promise((resolve) => setTimeout(resolve, 250)));
    expect(hint()).toBe(true);
  });

  it("is absent while the frame shows its original screen", async () => {
    await draw({});
    await fire(host.querySelector("[data-canvas-today-missing]")!, "click");
    expect(action()).toBeNull();
  });
});
