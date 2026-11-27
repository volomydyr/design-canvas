// @vitest-environment jsdom
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { PAGES } from "../../tool/tests/fixtures/edgeless-sets/design-canvas/project/flows";
import { layoutFlows, layoutKinds } from "../graph-layout";
import { allScreens, isJourney, openingDevice, type CanvasDeclaration, type CanvasFlow, type CanvasScreen } from "../types";

/**
 * A flow is a journey only with at least one edge, and never when it is `groupedOnly` or a `reference` flow (`isJourney`). A group
 * of screens with no edges is drawn as a set to compare whether or not it says so: User Flows lays out nothing for it and shows its
 * empty state, Grouped Screens holds every screen by kind, the views a frame is served with and the device the canvas opens on
 * are the ones the same lists marked `groupedOnly` give. A journey whose part on one device holds none of its edges is still drawn
 * on that device, as before. The fixture is tool/tests/fixtures/edgeless-sets: two long lists of phone pages, no edges, no mark,
 * after an explorer run that wrote no flows.
 */
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => undefined }) }));
(globalThis as { React?: typeof React }).React = React;
const { CanvasView } = await import("../canvas-view");
const { afterSwitch } = await import("./switch-settles");

const marked = (declaration: CanvasDeclaration): CanvasDeclaration => ({
  ...declaration,
  flows: declaration.flows.map((flow) => (flow.reference || flow.edges.length > 0 ? flow : { ...flow, groupedOnly: true })),
});
const screen = (id: string, extra: Partial<CanvasScreen> = {}): CanvasScreen => ({ id, label: id, note: "n", route: `/${id}`, kind: "Pages", ...extra });
const flow = (id: string, extra: Partial<CanvasFlow> = {}): CanvasFlow => ({ id, title: id, note: "n", screens: [screen(`${id}-a`), screen(`${id}-b`)], edges: [], ...extra });
/** The fixture with a desktop notice beside the phone pages, a set to compare that says so: a phone app's desktop. */
const withDesktopNotice = (declaration: CanvasDeclaration): CanvasDeclaration => ({
  ...declaration,
  flows: [...declaration.flows, { id: "desktop", title: "On a computer", note: "n", groupedOnly: true, edges: [], screens: [screen("desktop-notice", { kind: "Home" })] }],
});

describe("the journey rule", () => {
  it("is a journey only with an edge, and never as a set to compare or today's frames", () => {
    const edge = [{ from: "x-a", to: "x-b" }];
    expect(isJourney(flow("x", { edges: edge }))).toBe(true);
    expect(isJourney(flow("x"))).toBe(false);
    expect(isJourney(flow("x", { edges: edge, groupedOnly: true }))).toBe(false);
    expect(isJourney(flow("x", { edges: edge, reference: true }))).toBe(false);
    expect(isJourney(flow("x", { groupedOnly: true }))).toBe(false);
    expect(isJourney({ ...flow("x"), edges: undefined as unknown as CanvasFlow["edges"] })).toBe(false);
  });

  it("lays out nothing in User Flows for lists without edges, as for the same lists marked", () => {
    expect(PAGES.flows.map((one) => [one.id, one.screens.length, one.edges.length, one.groupedOnly ?? null])).toEqual([
      ["first-half", 14, 0, null],
      ["second-half", 12, 0, null],
    ]);
    expect(layoutFlows(PAGES).groups).toEqual([]);
    expect(layoutFlows(PAGES)).toEqual(layoutFlows(marked(PAGES)));
  });

  it("holds every screen under Grouped Screens by kind, exactly as the marked lists do", () => {
    const kinds = layoutKinds(PAGES);
    expect(kinds).toEqual(layoutKinds(marked(PAGES)));
    const ids = PAGES.flows.flatMap((one) => one.screens.map((each) => each.id));
    expect(kinds.groups.flatMap((group) => group.nodes.map((node) => node.screen.id)).sort()).toEqual([...ids].sort());
    for (const group of kinds.groups) for (const node of group.nodes) expect(`kind-${node.screen.kind}`).toBe(group.id);
    expect(kinds.groups.map((group) => group.title)).toEqual(["Home", "Lists", "Details", "Forms", "Settings"]);
  });

  it("serves each frame in the views the marked lists give, and opens on the device they open on", () => {
    expect(allScreens(PAGES).map((one) => [one.screen.id, one.view])).toEqual(allScreens(marked(PAGES)).map((one) => [one.screen.id, one.view]));
    expect(new Set(allScreens(PAGES).map((one) => one.view))).toEqual(new Set(["kinds"]));
    expect(openingDevice(PAGES)).toBe(openingDevice(marked(PAGES)));
    expect(openingDevice(PAGES)).toBe("phone");
    /* A phone app's one desktop page beside them: the canvas opens where most of its screens are, the phone, as marked. */
    expect(openingDevice(withDesktopNotice(PAGES))).toBe(openingDevice(marked(withDesktopNotice(PAGES))));
    expect(openingDevice(withDesktopNotice(PAGES))).toBe("phone");
  });

  it("opens on the device that holds most of the screens; on a tie, the first in the switch's order", () => {
    const of = (screens: CanvasScreen[]): CanvasDeclaration => ({ title: "t", note: "n", viewport: { w: 1440, h: 900 }, flows: [{ id: "f", title: "f", note: "n", edges: [], screens }] });
    const phones = (count: number) => Array.from({ length: count }, (_, at) => screen(`p${at}`, { device: "phone" }));
    const desktops = (count: number) => Array.from({ length: count }, (_, at) => screen(`d${at}`));
    /* A desktop journey beside many phone screens: still the phone, since it holds most of them. */
    const journey: CanvasDeclaration = { ...of(phones(5)), flows: [...of(phones(5)).flows, { id: "j", title: "j", note: "n", screens: desktops(2), edges: [{ from: "d0", to: "d1", label: "Presses Next" }] }] };
    expect(openingDevice(journey)).toBe("phone");
    expect(openingDevice(of([...desktops(3), ...phones(2)]))).toBe("desktop");
    expect(openingDevice(of([...desktops(2), ...phones(2)]))).toBe("desktop");
    expect(openingDevice(of([...phones(2), screen("t0", { device: "tablet" }), screen("t1", { device: "tablet" })]))).toBe("tablet");
    expect(openingDevice(of([screen("e0", { explain: "Why" }), screen("e1", { explain: "Why" }), ...phones(1)]))).toBe("phone");
    expect(openingDevice(of([]))).toBe("desktop");
  });

  it("draws a journey on a device where its part has no edges, judged by the whole declaration", () => {
    const journey: CanvasFlow = {
      id: "sign-in",
      title: "Signing in",
      note: "n",
      screens: [screen("welcome"), screen("form"), screen("form-phone", { device: "phone" })],
      edges: [{ from: "welcome", to: "form", label: "Presses Sign in" }],
    };
    const whole: CanvasDeclaration = { title: "T", note: "n", viewport: { w: 1440, h: 900 }, flows: [journey, flow("loose")] };
    /* The phone's part, as the canvas page cuts it: the phone frame alone, no edge between phone frames. */
    const phone: CanvasDeclaration = { ...whole, flows: [{ ...journey, screens: [journey.screens[2]], edges: [] }] };
    expect(layoutFlows(phone, undefined, whole).groups.map((group) => group.id)).toEqual(["sign-in"]);
    expect(layoutFlows(whole).groups.map((group) => group.id)).toEqual(["sign-in"]);
  });
});

const SHOTS = PAGES.flows.flatMap((one) => one.screens).map((each) => ({
  screenId: each.id,
  url: each.route,
  file: `${each.id}.png`,
  w: 390,
  h: 844,
  bytes: 1,
  capturedAt: "2026-01-05T10:00:00.000Z",
  claims: [],
  stable: true,
  tries: 1,
  hash: each.id,
}));
const json = (body: unknown) => Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } }));
const fakeServer = (input: RequestInfo | URL) => {
  const url = String(input);
  if (url.includes("/api/design-canvas/comments")) {
    if (url.includes("requests=1")) return json({ requests: [] });
    return json({ comments: [], waiting: {}, viewedAt: "2026-01-01T00:00:00.000Z" });
  }
  if (url.includes("system=1")) return json({ sets: [] });
  if (url.includes("cleanup=1")) return json({ items: [] });
  if (url.includes("/api/design-canvas/shots")) return json({ shots: SHOTS });
  return Promise.resolve(new Response("Not found", { status: 404 }));
};

describe("the canvas page on lists without edges", { timeout: 30_000 }, () => {
  let host: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    vi.stubGlobal("fetch", vi.fn(fakeServer));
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
  const open = async (declaration: CanvasDeclaration) => {
    await act(async () => root.render(createElement(CanvasView, { declaration, canvas: "pages" })));
    await settle();
  };
  const tab = async (name: string) => {
    await act(async () => ([...host.querySelectorAll("[data-canvas-toolbar] button")].find((one) => one.textContent?.trim().startsWith(name)) as HTMLButtonElement).click());
    await settle();
  };
  const pressedTab = () => [...host.querySelectorAll("[data-canvas-toolbar] button[aria-pressed='true']")].map((one) => one.textContent?.trim()).find((one) => one === "Grouped Screens" || one === "User Flows");
  const pressedDevice = () => host.querySelector("[data-canvas-device][aria-pressed='true']")?.getAttribute("data-canvas-device");
  const card = () => {
    const box = host.querySelector("[data-canvas-empty]");
    if (!box) return null;
    return {
      id: box.getAttribute("data-canvas-empty"),
      text: [...box.querySelectorAll("p")].map((one) => one.textContent),
      buttons: [...box.querySelectorAll("button")].map((one) => one.textContent),
    };
  };
  const sections = () => [...host.querySelectorAll("[data-canvas-group]")].map((one) => one.getAttribute("data-canvas-group"));

  it("opens on Grouped Screens on the phone, as the marked lists do, and shows the User Flows empty state", async () => {
    await open(marked(PAGES));
    const asMarked = { tab: pressedTab(), device: pressedDevice(), sections: sections() };
    act(() => root.unmount());
    root = createRoot(host);

    await open(PAGES);
    expect({ tab: pressedTab(), device: pressedDevice(), sections: sections() }).toEqual(asMarked);
    expect(asMarked).toEqual({ tab: "Grouped Screens", device: "phone", sections: ["kind-Home", "kind-Lists", "kind-Details", "kind-Forms", "kind-Settings"] });
    expect(card()).toBeNull();
    await tab("User Flows");
    expect(card()).toEqual({ id: "flows", text: ["No User Flows yet", "Claude draws how these screens lead to each other here"], buttons: ["Ask Claude", "Copy Prompt"] });
    expect(sections()).toEqual([]);
  });
});
