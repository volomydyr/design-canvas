// @vitest-environment jsdom
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { CanvasScreen } from "../types";

/**
 * What a frame shows from the start: every frame, on every tab, has the switch to the original screen, with one hint; linked to
 * none, a press shows that there is no original version and how to add one, in place of a picture. A real screen shown around
 * the options (`context`) has no switch. The screen's reference screenshots and its sticky note are drawn on the Exploration tab
 * only.
 */
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => undefined }) }));
(globalThis as { React?: typeof React }).React = React;
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const { CanvasFrame, NO_ORIGINAL, NO_ORIGINAL_TITLE } = await import("../canvas-frame");

const screen = (extra: Partial<CanvasScreen> = {}): CanvasScreen =>
  ({
    id: "wait-1-strip",
    label: "Strip",
    route: "/signup",
    sticky: "Quick to read",
    evidence: [{ name: "Their strip", file: "evidence/strip.png", w: 400, h: 300 }],
    ...extra,
  }) as CanvasScreen;

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const draw = (props: Record<string, unknown>) =>
  act(() => {
    root.render(
      createElement(CanvasFrame, {
        canvas: "signup",
        shot: null,
        manifestLoaded: true,
        scale: 0.5,
        viewport: { w: 1280, h: 860 },
        groupId: "wait",
        pins: [],
        nextNumber: 1,
        showTitle: true,
        verdict: null,
        commenting: false,
        onSave: async () => undefined,
        onDeletePin: () => undefined,
        onEditPin: async () => undefined,
        onFeedback: async () => undefined,
        openPin: null,
        onOpenPin: () => undefined,
        screen: screen(),
        ...props,
      } as never),
    );
  });

describe("an option frame on the Exploration tab", () => {
  it("shows a pressable switch when it is linked to no original screen: a press shows that there is none, a second the redesign", () => {
    draw({ explore: { option: 1 } });
    const button = host.querySelector<HTMLButtonElement>("[data-canvas-today-missing]");
    expect(button).not.toBeNull();
    expect(button!.hasAttribute("aria-disabled")).toBe(false);
    expect(button!.getAttribute("aria-pressed")).toBe("false");
    expect(host.querySelector("[data-canvas-no-original]")).toBeNull();
    act(() => button!.click());
    expect(button!.getAttribute("aria-pressed")).toBe("true");
    expect(host.querySelector("[data-canvas-showing]")?.getAttribute("data-canvas-showing")).toBe("no-original");
    const empty = host.querySelector("[data-canvas-no-original]");
    expect(empty?.textContent).toBe(`${NO_ORIGINAL_TITLE}${NO_ORIGINAL}`);
    expect(NO_ORIGINAL_TITLE).toBe("No original version");
    expect(NO_ORIGINAL).toBe("If this screen existed before your changes, how it looked shows up here");
    expect(host.querySelector("img[data-canvas-shot]")).toBeNull();
    expect(host.textContent).toContain("Original: Strip");
    act(() => button!.click());
    expect(host.querySelector("[data-canvas-showing]")).toBeNull();
    expect(host.querySelector("[data-canvas-no-original]")).toBeNull();
    expect(host.textContent).toContain("1. Strip");
  });
  it("shows the same unlinked switch when it records that there is no original (redesigns: null)", () => {
    draw({ explore: { option: 1 }, screen: screen({ redesigns: null }) });
    expect(host.querySelector("[data-canvas-today-missing]")).not.toBeNull();
    expect(host.querySelector("[data-canvas-today]")).toBeNull();
  });
  it("draws its reference screenshots and sticky note there", () => {
    draw({ explore: { option: 1 } });
    expect(host.querySelector("[data-canvas-evidence]")).not.toBeNull();
    expect(host.textContent).toContain("Quick to read");
  });
  it("has no switch on a context frame", () => {
    draw({ explore: {}, screen: screen({ context: true }) });
    expect(host.querySelector("[data-canvas-today-missing]")).toBeNull();
    expect(host.querySelector("[data-canvas-today]")).toBeNull();
  });
});

describe("the same screen on Grouped Screens or User Flows", () => {
  it("shows the unlinked switch, and no reference screenshots or sticky note", () => {
    draw({});
    expect(host.querySelector("[data-canvas-today-missing]")).not.toBeNull();
    expect(host.querySelector("[data-canvas-evidence]")).toBeNull();
    expect(host.textContent).not.toContain("Quick to read");
  });
  it("shows the pressable switch instead when it is linked to an original screen, and a press flips it", () => {
    const original = { id: "signup-original", label: "Signup", route: "/signup" } as CanvasScreen;
    draw({ showTitle: true, today: { screen: original, shot: null }, screen: screen({ redesigns: "signup-original" }) });
    expect(host.querySelector("[data-canvas-today-missing]")).toBeNull();
    const button = host.querySelector<HTMLButtonElement>("[data-canvas-today]");
    expect(button?.getAttribute("data-canvas-today")).toBe("signup-original");
    act(() => button!.click());
    expect(host.querySelector("[data-canvas-showing]")?.getAttribute("data-canvas-showing")).toBe("today");
    expect(host.textContent).toContain("Original: Signup");
  });
});
