// @vitest-environment jsdom
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { allScreens, type CanvasDeclaration, type CanvasScreen, twinPlan } from "../types";

/**
 * The shortcuts under a frame to the same screen on the other devices appear wherever that screen exists on another device: the
 * same page in the same state, however each was reached. A declared `twin` always wins; a state with no match on a device has
 * no shortcut there; a canvas of one device has none. Every way screens of several devices reach a canvas is covered here.
 */
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => undefined }) }));
(globalThis as { React?: typeof React }).React = React;
const { CanvasView } = await import("../canvas-view");
const { afterSwitch, settled } = await import("./switch-settles");

const screen = (id: string, extra: Partial<CanvasScreen> = {}) => ({ id, label: id, route: `/${id}`, kind: "Pages", ...extra }) as CanvasScreen;
const declare = (screens: CanvasScreen[], extra: Partial<CanvasDeclaration> = {}) =>
  ({ title: "Trips", note: "n", viewport: { w: 1440, h: 900 }, frameScale: 0.8, flows: [{ id: "f", title: "Flow", screens, edges: [] }], ...extra }) as unknown as CanvasDeclaration;
const plan = (declaration: CanvasDeclaration) => twinPlan(allScreens(declaration));
const twinIds = (declaration: CanvasDeclaration, id: string) => (plan(declaration).twins.get(id) ?? []).map((one) => one.id);

describe("which screens are the same screen on another device", () => {
  it("the explorer's states: the same presses on each device (its own `twin` written or not)", () => {
    const steps = [{ click: "Export" }];
    const d = declare([
      screen("trips", { route: "/trips", label: "Trips" }),
      screen("trips-export", { route: "/trips", label: "Export", steps }),
      screen("trips--phone", { route: "/trips", label: "Trips", device: "phone", twin: "trips" }),
      screen("trips-export--phone", { route: "/trips", label: "Export", device: "phone", steps }),
      screen("trips--tablet", { route: "/trips", label: "Trips", device: "tablet" }),
      screen("trips-export--tablet", { route: "/trips", label: "Export", device: "tablet", steps }),
    ]);
    expect(twinIds(d, "trips")).toEqual(["trips--tablet", "trips--phone"]);
    expect(twinIds(d, "trips-export")).toEqual(["trips-export--tablet", "trips-export--phone"]);
    expect(twinIds(d, "trips-export--phone")).toEqual(["trips-export", "trips-export--tablet"]);
    expect(twinIds(d, "trips--tablet")).toEqual(["trips", "trips--phone"]);
    expect(plan(d).notes).toEqual([]);
  });

  it("a phone state reached by other presses than on the desktop (a menu behind another button), by its name", () => {
    const d = declare([
      screen("trips-export", { route: "/trips", label: "Export", steps: [{ click: "Export" }], expect: ["Export trips"] }),
      screen("trips-export--phone", { route: "/trips", label: "Export", device: "phone", steps: [{ click: "Menu" }, { click: "Export" }], expect: ["Export trips"] }),
    ]);
    expect(twinIds(d, "trips-export")).toEqual(["trips-export--phone"]);
    expect(twinIds(d, "trips-export--phone")).toEqual(["trips-export"]);
  });

  it("or, named otherwise, by the same words proving both and the same last press", () => {
    const d = declare([
      screen("export", { route: "/trips", label: "Export dialog", steps: [{ click: "Export" }], expect: ["Export trips", "Download"] }),
      screen("export-phone", { route: "/trips", label: "Exporting", device: "phone", steps: [{ click: "More" }, { click: "Export" }], expect: ["Download", "Export trips"] }),
      /* Same words, another press: a different state that happens to share a hint. */
      screen("got-back", { route: "/trips", label: "Got back", steps: [{ click: "Got back" }], expect: ["Type an amount first"] }),
      screen("spent-phone", { route: "/trips", label: "Spent", device: "phone", steps: [{ click: "css=#row > button" }, { click: "Spent" }], expect: ["Type an amount first"] }),
    ]);
    expect(twinIds(d, "export")).toEqual(["export-phone"]);
    expect(twinIds(d, "got-back")).toEqual([]);
    expect(twinIds(d, "spent-phone")).toEqual([]);
  });

  it("screens declared by hand: the same route and pin with the same name; the pin, the data rules and the storage are the state", () => {
    const d = declare([
      screen("items", { route: "/items/", label: "Items" }),
      screen("items-empty", { route: "/items", state: "empty", label: "Items: none yet" }),
      screen("items-loading", { route: "/items", label: "Items", network: [{ hold: "ItemList" }] }),
      screen("items-phone", { route: "/items", label: "Items", device: "phone" }),
      screen("items-empty-phone", { route: "/items", state: "empty", label: "Items: none yet", device: "phone" }),
      screen("items-sorted", { route: "/items?sort=name&view=grid", label: "Items by name" }),
      screen("items-sorted-phone", { route: "/items?view=grid&sort=name", label: "Items by name", device: "phone" }),
    ]);
    expect(twinIds(d, "items")).toEqual(["items-phone"]);
    expect(twinIds(d, "items-empty")).toEqual(["items-empty-phone"]);
    expect(twinIds(d, "items-phone")).toEqual(["items"]);
    /* Loading on the desktop only: no phone shortcut, never a jump to the loaded phone page. */
    expect(twinIds(d, "items-loading")).toEqual([]);
    expect(twinIds(d, "items-sorted")).toEqual(["items-sorted-phone"]);
  });

  it("a declared `twin` always wins over a found one, on both sides", () => {
    const d = declare([
      screen("items", { route: "/items", label: "Items", twin: "items-cards-phone" }),
      screen("items-phone", { route: "/items", label: "Items", device: "phone" }),
      screen("items-cards-phone", { route: "/items-cards", label: "Cards", device: "phone" }),
      screen("items-tablet", { route: "/items", label: "Items", device: "tablet" }),
    ]);
    expect(twinIds(d, "items")).toEqual(["items-tablet", "items-cards-phone"]);
    expect(twinIds(d, "items-cards-phone")).toEqual(["items"]);
    /* The desktop's own word names another phone screen, so this one is not found to be its twin; the tablet still is. */
    expect(twinIds(d, "items-phone")).toEqual(["items-tablet"]);
  });

  it("exploration options and their states at several device sizes: the same option and state, whichever device's question drew it", () => {
    const frame = (question: string, option: string, state: string, device?: "phone" | "tablet") =>
      screen(`${question}-${option}${state === "default" ? "" : `-${state}`}`, {
        route: `/trips/design-canvas/explore/trips/${question}/${option}?state=${state}`,
        label: option,
        ...(device ? { device } : {}),
      });
    const d = declare([screen("trips", { route: "/trips" })], {
      explorations: [
        { id: "list", surface: "Trip list", title: "t", note: "n", round: 1, screens: [frame("list", "cards", "default"), frame("list", "cards", "empty"), frame("list", "rows", "default")] },
        { id: "list-phone", surface: "Trip list on the phone", title: "t", note: "n", round: 1, screens: [frame("list-phone", "cards", "default", "phone"), frame("list-phone", "rows", "default", "phone")] },
        /* Today's page with the option named in its query (a slotted question). */
        {
          id: "bar",
          surface: "Bar",
          title: "t",
          note: "n",
          round: 1,
          screens: [screen("bar-a", { route: "/trips?explore=trips/bar/a&state=default", label: "A" }), screen("bar-a-tablet", { route: "/trips?explore=trips/bar-tablet/a&state=default", label: "A", device: "tablet" })],
        },
      ],
    } as Partial<CanvasDeclaration>);
    expect(twinIds(d, "list-cards")).toEqual(["list-phone-cards"]);
    expect(twinIds(d, "list-rows")).toEqual(["list-phone-rows"]);
    expect(twinIds(d, "list-phone-cards")).toEqual(["list-cards"]);
    /* The empty state was drawn on the desktop only. */
    expect(twinIds(d, "list-cards-empty")).toEqual([]);
    expect(twinIds(d, "bar-a")).toEqual(["bar-a-tablet"]);
  });

  it("an exploration frame and a frame of the permanent views are never twins, even of one page", () => {
    const d = declare([screen("items", { route: "/items", label: "Items" })], {
      explorations: [{ id: "q", surface: "S", title: "t", note: "n", round: 1, screens: [screen("items-context-phone", { route: "/items", label: "Items", device: "phone", context: true })] }],
    } as Partial<CanvasDeclaration>);
    expect(twinIds(d, "items")).toEqual([]);
    expect(twinIds(d, "items-context-phone")).toEqual([]);
  });

  it("frames photographed from another app: only with a frame of that same app", () => {
    const d = {
      ...declare([screen("home", { route: "/", label: "Home" })]),
      flows: [
        { id: "f", title: "Flow", screens: [screen("home", { route: "/", label: "Home" }), screen("home-phone", { route: "/", label: "Home", device: "phone" })], edges: [] },
        { id: "old", title: "Old", app: "legacy", screens: [screen("old-home", { route: "/", label: "Home" }), screen("old-home-phone", { route: "/", label: "Home", device: "phone" })], edges: [] },
      ],
    } as unknown as CanvasDeclaration;
    expect(twinIds(d, "home")).toEqual(["home-phone"]);
    expect(twinIds(d, "old-home")).toEqual(["old-home-phone"]);
  });

  it("the originals behind the before switch and the explanation frames have none and are never one", () => {
    const d = {
      ...declare([]),
      flows: [
        { id: "f", title: "Flow", screens: [screen("home", { route: "/", label: "Home", redesigns: "was-home" }), screen("why", { label: "Sign in", explain: "On the identity provider", route: undefined })], edges: [] },
        { id: "before", title: "Before", reference: true, screens: [screen("was-home", { route: "/", label: "Home" }), screen("was-home-phone", { route: "/", label: "Home", device: "phone" })], edges: [] },
      ],
    } as unknown as CanvasDeclaration;
    expect(twinIds(d, "home")).toEqual([]);
    expect(twinIds(d, "was-home")).toEqual([]);
    expect(twinIds(d, "why")).toEqual([]);
  });

  it("a foldable phone's two folds are one device: never each other's twin, and the desktop jumps to the unfolded one, without a note", () => {
    const d = declare([
      screen("capture", { route: "/capture", label: "Capture" }),
      screen("capture-folded", { route: "/capture", label: "Capture, Folded", device: "phone", fold: "folded" }),
      screen("capture-unfolded", { route: "/capture", label: "Capture, Unfolded", device: "phone", fold: "unfolded" }),
    ]);
    expect(twinIds(d, "capture")).toEqual(["capture-unfolded"]);
    expect(twinIds(d, "capture-folded")).toEqual(["capture"]);
    expect(twinIds(d, "capture-unfolded")).toEqual(["capture"]);
    expect(plan(d).notes).toEqual([]);
  });

  it("where two fit equally the closest wins, the same id but for its device first, and the run is told which it linked", () => {
    const d = declare([
      screen("settings", { route: "/", label: "Settings" }),
      screen("settings-2--phone", { route: "/", label: "Settings", device: "phone", steps: [{ click: "Menu" }, { click: "Settings" }] }),
      screen("settings--phone", { route: "/", label: "Settings", device: "phone", steps: [{ click: "Account" }, { click: "Settings" }] }),
    ]);
    expect(twinIds(d, "settings")).toEqual(["settings--phone"]);
    expect(plan(d).notes).toEqual([
      `twins: "settings" (desktop) jumps to "settings--phone" on the phone, the closest of 2 phone frames of the same page and state (also "settings-2--phone"): give "settings" a "twin" to choose another`,
    ]);
    /* A repeat of a frame is never chosen over the frame it repeats, and says nothing. */
    const again = declare([screen("home", { route: "/", label: "Home" }), screen("home--phone", { route: "/", label: "Home", device: "phone" }), screen("home-in-trip--phone", { route: "/", label: "Home", device: "phone", repeats: "home--phone" })]);
    expect(twinIds(again, "home")).toEqual(["home--phone"]);
    expect(plan(again).notes).toEqual([]);
  });

  it("a canvas of one device has none, however alike its screens are", () => {
    const d = declare([screen("a", { route: "/", label: "Home" }), screen("b", { route: "/", label: "Home", state: "x" }), screen("c", { route: "/c" })]);
    expect(plan(d).twins.size).toBe(0);
  });
});

describe("the shortcuts under a frame", () => {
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
  const settle = async () => {
    for (let i = 0; i < 6; i += 1) await act(async () => new Promise((done) => setTimeout(done, 10)));
    await afterSwitch(host);
  };
  const jumps = (id: string) => [...host.querySelectorAll(`[data-canvas-screen="${id}"] [data-canvas-twin]`)].map((one) => one.getAttribute("data-canvas-twin"));
  const camera = () => (window as unknown as { __devCanvas: { read: () => { x: number; y: number; z: number } } }).__devCanvas.read();
  const frameBox = (id: string) => {
    const figure = host.querySelector<HTMLElement>(`[data-canvas-screen="${id}"]`);
    const frame = figure?.closest<HTMLElement>('div.absolute[style*="left"]');
    return { x: Number.parseFloat(frame?.style.left ?? "NaN"), w: Number.parseFloat(figure?.style.width ?? "NaN") };
  };

  it("appear on every side of a hand-declared canvas with no `twin` written, and a jump lands on the twin", async () => {
    const declaration = declare([
      screen("about", { route: "/about", label: "About" }),
      screen("home", { route: "/", label: "Home" }),
      screen("home-tablet", { route: "/", label: "Home", device: "tablet" }),
      screen("home-phone", { route: "/", label: "Home", device: "phone" }),
      screen("about-phone", { route: "/about", label: "About", device: "phone", state: "short" }),
    ]);
    await act(async () => root.render(createElement(CanvasView, { declaration, canvas: "trips" })));
    await settle();
    expect(jumps("home")).toEqual(["tablet", "phone"]);
    /* No match for About on another device: no shortcut, never one to another state. */
    expect(jumps("about")).toEqual([]);
    await act(async () => (host.querySelector('[data-canvas-screen="home"] [data-canvas-twin="phone"]') as HTMLButtonElement).click());
    await settle();
    /* The jump lands after the switch, however slow the frames are: read it once the canvas is at rest. */
    await settled(host);
    expect(host.querySelector('[data-canvas-device="phone"]')?.getAttribute("aria-pressed")).toBe("true");
    expect(jumps("home-phone")).toEqual(["desktop", "tablet"]);
    expect(jumps("about-phone")).toEqual([]);
    /* The camera is on the twin: the middle of the window (the camera's origin in jsdom) is over the phone frame. */
    const { x, w } = frameBox("home-phone");
    const middle = -camera().x / camera().z;
    expect(middle).toBeGreaterThanOrEqual(x);
    expect(middle).toBeLessThanOrEqual(x + w);
  });

  it("land on the tab that draws the twin when the tab in view does not", async () => {
    const declaration = {
      ...declare([]),
      flows: [
        { id: "f", title: "Flow", screens: [screen("home", { route: "/", label: "Home" }), screen("menu", { route: "/", label: "Menu", steps: [{ click: "Menu" }] })], edges: [{ from: "home", to: "menu", label: "Opens the menu" }] },
        { id: "p", title: "Phone", screens: [screen("home-phone", { route: "/", label: "Home", device: "phone" }), screen("menu-phone", { route: "/", label: "Menu", device: "phone", flowOnly: true, steps: [{ click: "More" }, { click: "Menu" }] })], edges: [{ from: "home-phone", to: "menu-phone", label: "Opens the menu" }] },
      ],
    } as unknown as CanvasDeclaration;
    await act(async () => root.render(createElement(CanvasView, { declaration, canvas: "trips" })));
    await settle();
    const tab = (name: string) => [...host.querySelectorAll("button")].find((one) => one.textContent === name) as HTMLButtonElement;
    expect(tab("Grouped Screens").getAttribute("aria-pressed")).toBe("true");
    await act(async () => (host.querySelector('[data-canvas-screen="menu"] [data-canvas-twin="phone"]') as HTMLButtonElement).click());
    await settle();
    expect(host.querySelector('[data-canvas-device="phone"]')?.getAttribute("aria-pressed")).toBe("true");
    expect(tab("User Flows").getAttribute("aria-pressed")).toBe("true");
    expect(jumps("menu-phone")).toEqual(["desktop"]);
  });

  it("never appear on a canvas of one device", async () => {
    const declaration = declare([screen("home", { route: "/", label: "Home" }), screen("home-2", { route: "/", label: "Home", state: "b" })]);
    await act(async () => root.render(createElement(CanvasView, { declaration, canvas: "trips" })));
    await settle();
    expect(host.querySelectorAll("[data-canvas-twin]").length).toBe(0);
  });
});
