// @vitest-environment jsdom
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { CanvasDeclaration } from "../types";

/**
 * Every capability in view from the start, on the real canvas (`CanvasView`): the Exploration tab, the device switch and Hand Off
 * are always there, and a view with nothing on it says what would be there and offers the button that asks the agent for it
 * (empty-requests.test.ts). On the Design System
 * canvas, its Cleanup tab is always there too, and both say what they hold before the agent has built them.
 */
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => undefined }) }));
(globalThis as { React?: typeof React }).React = React;
const { CanvasView } = await import("../canvas-view");
const { afterSwitch } = await import("./switch-settles");

const screen = (id: string, extra: Record<string, unknown> = {}) => ({ id, label: id, route: `/${id}`, kind: "Pages", ...extra });
const PLAIN = {
  title: "Trips",
  viewport: { w: 1440, h: 900 },
  flows: [{ id: "f", title: "Flow", screens: [screen("list"), screen("detail")], edges: [{ from: "list", to: "detail", action: "Open" }] }],
} as unknown as CanvasDeclaration;
const OPTIONS_ONLY = {
  title: "Help",
  viewport: { w: 1440, h: 900 },
  flows: [],
  explorations: [{ id: "help", surface: "Help Panel", title: "How does the help read?", note: "N", screens: [screen("help-1", { route: "/design-canvas/explore/help/q/1-a?state=default" })] }],
} as unknown as CanvasDeclaration;
const SYSTEM = { title: "Design System", system: true, flows: [] } as unknown as CanvasDeclaration;

let cleanupServed: unknown = { items: [] };
const answer = (body: unknown) => Promise.resolve(new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } }));
const fakeServer = (url: string) => {
  if (url.includes("/api/design-canvas/comments")) return answer({ comments: [], waiting: {}, viewedAt: "2026-01-01T00:00:00.000Z" });
  if (url.includes("system=1")) return answer({ sets: [] });
  if (url.includes("cleanup=1")) return answer(cleanupServed);
  return Promise.resolve(new Response("Not found", { status: 404 }));
};

describe("every capability in view from the start", () => {
  let host: HTMLDivElement;
  let root: Root;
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
    cleanupServed = { items: [] };
  });

  const open = async (declaration: CanvasDeclaration, canvas: string) => {
    await act(async () => root.render(createElement(CanvasView, { declaration, canvas })));
    for (let i = 0; i < 5; i += 1) await act(async () => new Promise((done) => setTimeout(done, 10)));
  };
  const tabs = () =>
    [...host.querySelectorAll("[data-canvas-toolbar] button[aria-pressed]")]
      .filter((one) => !one.hasAttribute("data-canvas-device") && !/Comment/.test(one.textContent ?? ""))
      .map((one) => one.textContent?.trim());
  const press = async (name: string) => {
    await act(async () => ([...host.querySelectorAll("[data-canvas-toolbar] button")].find((one) => one.textContent?.trim().startsWith(name)) as HTMLButtonElement).click());
    await afterSwitch(host);
  };
  const empty = () => {
    const box = host.querySelector("[data-canvas-empty]");
    return box ? { id: box.getAttribute("data-canvas-empty"), text: [...box.querySelectorAll("p")].map((one) => one.textContent) } : null;
  };

  it("keeps one tab order on every canvas, Exploration last, and opens on the first tab with something on it", async () => {
    await open(PLAIN, "trips");
    expect(tabs()).toEqual(["Grouped Screens", "User Flows", "Exploration"]);
    await press("Exploration");
    expect(empty()).toEqual({
      id: "explore",
      text: ["No design options yet", "Claude builds a few versions of a screen in your real app and shows them here side by side"],
    });
    act(() => root.unmount());
    root = createRoot(host);
    await open(OPTIONS_ONLY, "help");
    expect(tabs()).toEqual(["Grouped Screens", "User Flows", "Exploration"]);
    const pressed = () => [...host.querySelectorAll("[data-canvas-toolbar] button[aria-pressed='true']")].map((one) => one.textContent?.trim());
    expect(pressed()).toContain("Exploration");
    await press("Grouped Screens");
    expect(empty()?.text).toEqual(["No Grouped Screens yet", "This canvas holds design options only. Its screens show up here once a pick is built into the app"]);
  });

  it("opens a canvas of options and their originals on Exploration: the originals feed the switch and draw no tab", async () => {
    const WITH_ORIGINALS = {
      ...OPTIONS_ONLY,
      flows: [{ id: "help-today", title: "Today", reference: true, screens: [screen("help-today", { route: "/help" })], edges: [] }],
    } as unknown as CanvasDeclaration;
    await open(WITH_ORIGINALS, "help");
    const pressed = [...host.querySelectorAll("[data-canvas-toolbar] button[aria-pressed='true']")].map((one) => one.textContent?.trim());
    expect(pressed).toContain("Exploration");
  });

  it("always offers all three devices, desktop, tablet and phone, and one with no screens says how to get them", async () => {
    await open(PLAIN, "trips");
    const switches = [...host.querySelectorAll("[data-canvas-device]")];
    expect(switches.map((one) => one.getAttribute("data-canvas-device"))).toEqual(["desktop", "tablet", "phone"]);
    expect(switches.map((one) => one.getAttribute("title"))).toEqual(["Desktop screens", "Tablet screens", "Phone screens"]);
    expect(switches.map((one) => one.getAttribute("aria-pressed"))).toEqual(["true", "false", "false"]);
    expect(empty()).toBeNull();
    await act(async () => (host.querySelector('[data-canvas-device="tablet"]') as HTMLButtonElement).click());
    await afterSwitch(host);
    expect(empty()).toEqual({ id: "device-tablet", text: ["No tablet screens on this canvas", "The tablet layout of this canvas's screens shows up here"] });
    await act(async () => (host.querySelector('[data-canvas-device="phone"]') as HTMLButtonElement).click());
    await afterSwitch(host);
    expect(empty()).toEqual({ id: "device-phone", text: ["No phone screens on this canvas", "The phone layout of this canvas's screens shows up here"] });
  });

  it("opens a canvas of tablet screens only on the tablet", async () => {
    const TABLET_ONLY = {
      title: "Tablet",
      viewport: { w: 1440, h: 900 },
      flows: [{ id: "f", title: "Flow", screens: [screen("board", { device: "tablet" }), screen("lane", { device: "tablet" })], edges: [] }],
    } as unknown as CanvasDeclaration;
    await open(TABLET_ONLY, "tablet");
    expect(host.querySelector('[data-canvas-device="tablet"]')?.getAttribute("aria-pressed")).toBe("true");
    expect(empty()).toBeNull();
    await act(async () => (host.querySelector('[data-canvas-device="desktop"]') as HTMLButtonElement).click());
    await afterSwitch(host);
    expect(empty()).toEqual({ id: "device-desktop", text: ["No desktop screens on this canvas", "The desktop layout of this canvas's screens shows up here"] });
  });

  it("says an exploration has no tablet options when the canvas has tablet screens elsewhere", async () => {
    const MIXED = {
      ...OPTIONS_ONLY,
      flows: [{ id: "f", title: "Flow", screens: [screen("board", { device: "tablet" })], edges: [] }],
    } as unknown as CanvasDeclaration;
    await open(MIXED, "help");
    expect(tabs()[0]).toBe("Grouped Screens");
    await press("Exploration");
    await act(async () => (host.querySelector('[data-canvas-device="tablet"]') as HTMLButtonElement).click());
    await afterSwitch(host);
    expect(empty()).toEqual({ id: "explore-tablet", text: ["No tablet options in this exploration", "Options for the tablet show up here, beside the others"] });
  });

  it("shows no Hand Off while nothing waits", async () => {
    await open(PLAIN, "trips");
    expect([...host.querySelectorAll("button")].some((one) => /^Send to Claude/.test(one.textContent ?? ""))).toBe(false);
  });

  it("opens the Design System canvas on what it holds before it is built, with its Cleanup tab beside it", async () => {
    await open(SYSTEM, "design-system");
    expect(tabs()).toEqual(["Design System", "Cleanup"]);
    expect(empty()).toEqual({ id: "system", text: ["No Design System yet", "Claude photographs every shared part in each state and puts them here"] });
    await press("Cleanup");
    expect(empty()).toEqual({ id: "cleanup", text: ["No cleanup yet", "Claude finds hand-drawn copies and look-alike parts and lists them here"] });
  });

  it("keeps the device switch pressable on the Design System canvas, with an empty state on a device without parts", async () => {
    await open(SYSTEM, "design-system");
    const phone = host.querySelector('[data-canvas-device="phone"]') as HTMLButtonElement;
    expect(phone.disabled).toBe(false);
    await act(async () => phone.click());
    await afterSwitch(host);
    expect(empty()).toEqual({
      id: "device-phone",
      text: ["No phone parts yet", "The Design System shows parts as your desktop screens draw them"],
    });
  });

  it("says there is nothing to clean up once the audit ran and found nothing", async () => {
    cleanupServed = { builtAt: "2026-11-06T00:00:00.000Z", items: [] };
    await open(SYSTEM, "design-system");
    await press("Cleanup");
    expect(empty()).toEqual({ id: "cleanup", text: ["Nothing to clean up"] });
  });
});
