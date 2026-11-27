// @vitest-environment jsdom
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { CanvasDeclaration, CanvasScreen } from "../types";

/**
 * The top of the canvas, inside `data-canvas-toolbar` (the area the note box keeps clear of): two groups and nothing nested past
 * them. The first group holds the views, one divider and the three devices, each a control of the group itself; a selected
 * device takes a selected view's fill. The second holds Comment, a plain item of its icon and its word whose key, C, works
 * without being drawn, and Send to Agent while something waits to be sent. The bar is there from the first frame: it never waits on the comments, and
 * no placeholder stands in for it. A view tab with nothing to show on the device in view is clearly dimmer by the empty state's
 * own rule (`teachFor`), still pressable, and opens that empty state.
 */
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => undefined }) }));
(globalThis as { React?: typeof React }).React = React;
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const { CanvasView } = await import("../canvas-view");
const { afterSwitch } = await import("./switch-settles");
const { BAR_EMPTY, BAR_TAB_ON } = await import("../canvas-motion");

const screen = (id: string) => ({ id, label: id, route: `/${id}`, kind: "Pages" }) as CanvasScreen;
/* Screens on the desktop and no exploration: the Exploration tab is empty on every device, the others only off the desktop. */
const DECLARATION = {
  title: "Trips",
  note: "n",
  viewport: { w: 1440, h: 900 },
  frameScale: 0.8,
  flows: [{ id: "f", title: "Flow", screens: [screen("list"), screen("detail")], edges: [{ from: "list", to: "detail", label: "Opens a trip" }] }],
} as unknown as CanvasDeclaration;
const COMMENT = {
  id: "c1",
  flowId: "f",
  screenId: "list",
  label: "list",
  route: "/list",
  state: null,
  region: { xPct: 10, yPct: 10, wPct: 20, hPct: 20 },
  image: "",
  note: "words",
  createdAt: "2026-11-01T10:00:00.000Z",
};
const answer = (body: unknown) => new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });

describe("the top of the canvas", () => {
  let host: HTMLDivElement;
  let root: Root;
  /** What the comments route answers: the one note, none, or no answer yet. */
  let notes: "one" | "none" | "never" = "one";
  beforeEach(() => {
    notes = "one";
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("/api/design-canvas/comments")) {
          if (notes === "never") return new Promise<Response>(() => undefined);
          return Promise.resolve(answer({ comments: notes === "one" ? [COMMENT] : [], waiting: {}, viewedAt: "2026-01-01T00:00:00.000Z" }));
        }
        return Promise.resolve(new Response("Not found", { status: 404 }));
      }),
    );
    if (!HTMLElement.prototype.setPointerCapture) {
      HTMLElement.prototype.setPointerCapture = () => undefined;
      HTMLElement.prototype.releasePointerCapture = () => undefined;
    }
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  });
  const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
  const settle = async () => {
    for (let i = 0; i < 8; i += 1) await wait(10);
    await afterSwitch(host);
  };
  const open = async () => {
    await act(async () => root.render(createElement(CanvasView, { declaration: DECLARATION, canvas: "trips" })));
    await settle();
  };
  const top = () => host.querySelector("[data-canvas-toolbar]") as HTMLElement;
  const tab = (name: string) => [...host.querySelectorAll("[data-canvas-bar] button")].find((one) => one.textContent === name) as HTMLButtonElement;

  const bar = () => host.querySelector("[data-canvas-bar]") as HTMLElement;
  const actions = () => host.querySelector("[data-canvas-actions]") as HTMLElement;
  const comment = () => host.querySelector("[data-canvas-comment]") as HTMLButtonElement;
  /** An element's own fill: a class that paints its background, a 1px line left out. */
  const filled = (one: Element) => !one.classList.contains("w-px") && [...one.classList].some((name) => name.startsWith("bg-"));
  /** The parts a reader meets: what is hidden from everyone (the room kept for Send) is left out. */
  const shown = (one: Element) => !one.closest("[aria-hidden='true']");

  it("is two groups: the views, one divider and the devices; then Comment and Send to Agent, in that tab order", async () => {
    await open();
    const groups = [...top().querySelectorAll("*")].filter((one) => shown(one) && one.matches("[data-canvas-chrome]"));
    expect(groups).toEqual([bar(), actions()]);
    const names = [...top().querySelectorAll("button")].map((one) => one.getAttribute("aria-label") ?? one.textContent?.trim());
    expect(names).toEqual(["Grouped Screens", "User Flows", "Exploration", "Desktop screens", "Tablet screens", "Phone screens", "Comment", "Send to Claude1", "More send options"]);
    /* One divider, between the views and the devices. */
    const lines = [...bar().children].filter((one) => one.hasAttribute("data-canvas-divider"));
    expect(lines.length).toBe(1);
    const order = [...bar().children].map((one) => (one.hasAttribute("data-canvas-divider") ? "divider" : one.hasAttribute("data-canvas-device") ? "device" : "view"));
    expect(order).toEqual(["view", "view", "view", "divider", "device", "device", "device"]);
    expect(host.querySelector("[data-canvas-toolbar] [data-canvas-divider] ~ [data-canvas-divider]")).toBeNull();
  });

  it("nests nothing past group then control: every control sits in its group, and no fill holds more than one other", async () => {
    await open();
    for (const button of top().querySelectorAll("button")) {
      if (button.closest("[data-canvas-handoff]")) expect(button.parentElement?.hasAttribute("data-canvas-handoff")).toBe(true);
      else expect([bar(), actions()]).toContain(button.parentElement);
    }
    expect(actions().querySelector("[data-canvas-handoff]")?.parentElement?.parentElement).toBe(actions());
    /* Fills inside fills: a group holds a control's fill, and nothing deeper has one of its own. */
    const depth = (one: Element) => {
      let count = 0;
      for (let at: Element | null = one; at && at !== top(); at = at.parentElement) if (filled(at)) count += 1;
      return count;
    };
    const deepest = Math.max(...[...top().querySelectorAll("*")].filter(shown).map(depth));
    expect(deepest).toBeLessThanOrEqual(2);
    /* The devices have no track: no container between them and the group, and the one in view takes a view's selected fill. */
    expect(host.querySelector("[data-canvas-devices], [data-canvas-device-thumb]")).toBeNull();
    const desktop = host.querySelector('[data-canvas-device="desktop"]') as HTMLButtonElement;
    expect(desktop.getAttribute("aria-pressed")).toBe("true");
    for (const token of BAR_TAB_ON.split(" ")) expect(desktop.classList.contains(token)).toBe(true);
  });

  it("draws no key on Comment, whose key still turns comment mode on and off; Comment on takes a view's selected fill", async () => {
    await open();
    expect(comment().getAttribute("aria-keyshortcuts")).toBe("C");
    expect(comment().textContent).toBe("Comment");
    expect(comment().querySelector("kbd, [data-canvas-key]")).toBeNull();
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "c", bubbles: true }));
    });
    expect(comment().getAttribute("aria-pressed")).toBe("true");
    for (const token of BAR_TAB_ON.split(" ")) expect(comment().classList.contains(token)).toBe(true);
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "c", bubbles: true }));
    });
    expect(comment().getAttribute("aria-pressed")).toBe("false");
    await act(async () => comment().click());
    expect(comment().getAttribute("aria-pressed")).toBe("true");
  });

  it("holds Comment alone in its group with nothing to send", async () => {
    notes = "none";
    await open();
    expect([...actions().querySelectorAll("button")]).toEqual([comment()]);
    expect(actions().querySelector("[data-canvas-handoff]")).toBeNull();
  });

  it("is there from the first frame, before the comments are known: no placeholder, nothing hidden, no room kept for Send", async () => {
    notes = "never";
    await act(async () => root.render(createElement(CanvasView, { declaration: DECLARATION, canvas: "trips" })));
    expect(host.querySelector("[data-canvas-toolbar-loading]")).toBeNull();
    expect(top().classList.contains("invisible")).toBe(false);
    const names = [...top().querySelectorAll("button")].map((one) => one.getAttribute("aria-label") ?? one.textContent?.trim());
    expect(names).toEqual(["Grouped Screens", "User Flows", "Exploration", "Desktop screens", "Tablet screens", "Phone screens", "Comment"]);
    /* Nothing hidden stands in for Send: with nothing to send the top is centered as it is. */
    expect(top().querySelector("[aria-hidden='true'] [data-canvas-handoff], [data-canvas-send-room]")).toBeNull();
  });

  it("draws User Flows dimmer on a canvas whose flows join no screens, as its empty state says", async () => {
    const edgeless = { ...DECLARATION, flows: [{ ...DECLARATION.flows[0], edges: [] }] } as unknown as CanvasDeclaration;
    await act(async () => root.render(createElement(CanvasView, { declaration: edgeless, canvas: "trips" })));
    await settle();
    expect([...host.querySelectorAll("[data-canvas-tab-empty]")].map((one) => one.textContent)).toEqual(["User Flows", "Exploration"]);
    await act(async () => tab("User Flows").click());
    await settle();
    expect(host.querySelector("[data-canvas-empty]")).not.toBeNull();
  });

  it("draws an empty view's tab dimmer by the empty state's own rule, still pressable to that empty state", async () => {
    await open();
    const empty = () => [...host.querySelectorAll("[data-canvas-tab-empty]")].map((one) => one.textContent);
    expect(empty()).toEqual(["Exploration"]);
    expect(BAR_EMPTY.split(" ")).toContain("text-[rgb(121_124_124)]");
    for (const token of BAR_EMPTY.split(" ")) expect(tab("Exploration").classList.contains(token)).toBe(true);
    /* Off the desktop every view is empty here; the tab in view keeps its chosen look. */
    await act(async () => (host.querySelector('[data-canvas-device="phone"]') as HTMLButtonElement).click());
    await settle();
    expect(empty()).toEqual(["Grouped Screens", "User Flows", "Exploration"]);
    expect(tab("Grouped Screens").getAttribute("aria-pressed")).toBe("true");
    for (const token of BAR_TAB_ON.split(" ")) expect(tab("Grouped Screens").classList.contains(token)).toBe(true);
    await act(async () => (host.querySelector('[data-canvas-device="desktop"]') as HTMLButtonElement).click());
    await settle();
    await act(async () => tab("Exploration").click());
    await settle();
    expect(host.querySelector("[data-canvas-empty]")).not.toBeNull();
  });
});
