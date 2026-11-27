// @vitest-environment jsdom
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { CanvasDeclaration } from "../types";

/**
 * Every empty view that can be asked for has a button named by its action and a lesser Copy beside it. A press sends no text:
 * only `{ request: { id, device, frame? } }`. The card then says what came of it, from the route's answer and then the route's
 * own record (`?requests=1`): sent to a waiting agent (Explore Options says the agent will ask in the chat first), kept with no
 * agent waiting (Hand Off's own words, pointing at Copy), and its button again once the session working it ended. Copy puts the
 * waiter's own prompt on the clipboard. A frame with no original offers Add Original under its note. The card takes presses
 * while the stage around it does not, and its buttons are reachable by keyboard.
 */
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => undefined }) }));
(globalThis as { React?: typeof React }).React = React;
const { CanvasView } = await import("../canvas-view");
const { afterSwitch } = await import("./switch-settles");
const { requestPrompt } = await import("../handoff");
const { NO_AGENT_WAITING, REQUEST_SENT, REQUEST_SENT_EXPLORE } = await import("../canvas-handoff");

const screen = (id: string, extra: Record<string, unknown> = {}) => ({ id, label: id, route: `/${id}`, kind: "Pages", ...extra });
const PLAIN = {
  title: "Trips",
  viewport: { w: 1440, h: 900 },
  flows: [{ id: "f", title: "Flow", groupedOnly: true, screens: [screen("list"), screen("detail")], edges: [] }],
} as unknown as CanvasDeclaration;
const FLOWS_ONLY = {
  title: "Trips",
  viewport: { w: 1440, h: 900 },
  flows: [{ id: "f", title: "Flow", screens: [screen("list", { flowOnly: true })], edges: [] }],
} as unknown as CanvasDeclaration;
const OPTIONS_ONLY = {
  title: "Help",
  viewport: { w: 1440, h: 900 },
  flows: [],
  explorations: [{ id: "help", surface: "Help Panel", title: "How does the help read?", note: "N", screens: [screen("help-1")] }],
} as unknown as CanvasDeclaration;
const SYSTEM = { title: "Design System", system: true, flows: [] } as unknown as CanvasDeclaration;
const SHOTS = ["list", "detail", "help-1"].map((screenId) => ({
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
}));

let cleanupServed: unknown = { items: [] };
/** What the route says of the canvas's requests, and what a press answers. */
let requestsServed: unknown[] = [];
let listening = true;
/** The agent's state the canvas server tells, or null for a server that does not say. */
let agentServed: unknown = null;
let posted: unknown[] = [];
const json = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }));
const fakeServer = (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input);
  if (url.includes("/api/design-canvas/comments")) {
    if (init?.method === "POST") {
      posted.push(JSON.parse(String(init.body)));
      return json({ at: "2026-11-17T10:00:00.000Z", listening });
    }
    if (url.includes("requests=1")) return json({ requests: requestsServed });
    return json({ comments: [], waiting: {}, viewedAt: "2026-01-01T00:00:00.000Z" });
  }
  if (url.includes("system=1")) return json({ sets: [] });
  if (url.includes("cleanup=1")) return json(cleanupServed);
  if (url.includes("/api/design-canvas/shots")) return json({ shots: SHOTS });
  if (url.includes("/api/design-canvas/agent")) return agentServed === null ? Promise.resolve(new Response("Not found", { status: 404 })) : json(agentServed);
  return Promise.resolve(new Response("Not found", { status: 404 }));
};

describe("the empty views' buttons", { timeout: 30_000 }, () => {
  let host: HTMLDivElement;
  let root: Root;
  let clipboard: string[];
  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    posted = [];
    requestsServed = [];
    listening = true;
    clipboard = [];
    vi.stubGlobal("fetch", vi.fn(fakeServer));
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (text: string) => void clipboard.push(text) } });
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
    vi.useRealTimers();
    cleanupServed = { items: [] };
    agentServed = null;
  });

  const settle = async () => {
    for (let i = 0; i < 6; i += 1) await act(async () => new Promise((done) => setTimeout(done, 10)));
    await afterSwitch(host);
  };
  const open = async (declaration: CanvasDeclaration, canvas: string) => {
    await act(async () => root.render(createElement(CanvasView, { declaration, canvas })));
    await settle();
  };
  const tab = async (name: string) => {
    await act(async () => ([...host.querySelectorAll("[data-canvas-toolbar] button")].find((one) => one.textContent?.trim().startsWith(name)) as HTMLButtonElement).click());
    await settle();
  };
  const onDevice = async (one: string) => {
    await act(async () => (host.querySelector(`[data-canvas-device="${one}"]`) as HTMLButtonElement).click());
    await settle();
  };
  const card = () => {
    const box = host.querySelector("[data-canvas-empty]");
    if (!box) return null;
    return {
      id: box.getAttribute("data-canvas-empty"),
      text: [...box.querySelectorAll("p")].map((one) => one.textContent),
      buttons: [...box.querySelectorAll("button")].map((one) => one.textContent),
    };
  };
  const button = (label: string) => [...host.querySelectorAll("[data-canvas-empty] button")].find((one) => one.textContent === label) as HTMLButtonElement;

  it("gives every card that can be asked for its button and Copy, and none to a card nothing can be asked for", async () => {
    await open(PLAIN, "trips");
    await tab("User Flows");
    expect(card()).toEqual({ id: "flows", text: ["No User Flows yet", "Claude draws how these screens lead to each other here"], buttons: ["Ask Claude", "Copy Prompt"] });
    await tab("Exploration");
    expect(card()).toEqual({ id: "explore", text: ["No design options yet", "Claude builds a few versions of a screen in your real app and shows them here side by side"], buttons: ["Ask Claude", "Copy Prompt"] });
    await onDevice("phone");
    expect(card()).toEqual({
      id: "device-phone",
      text: ["No phone screens on this canvas", "The phone layout of this canvas's screens shows up here"],
      buttons: ["Ask Claude", "Copy Prompt"],
    });
    await onDevice("tablet");
    expect(card()?.buttons).toEqual(["Ask Claude", "Copy Prompt"]);

    act(() => root.unmount());
    root = createRoot(host);
    await open(FLOWS_ONLY, "trips");
    await tab("Grouped Screens");
    expect(card()).toEqual({ id: "kinds", text: ["No Grouped Screens yet", "The screens of this canvas show up here, grouped by kind"], buttons: ["Ask Claude", "Copy Prompt"] });

    act(() => root.unmount());
    root = createRoot(host);
    await open(OPTIONS_ONLY, "help");
    await onDevice("phone");
    expect(card()?.buttons).toEqual(["Ask Claude", "Copy Prompt"]);
    await tab("Grouped Screens");
    await onDevice("desktop");
    /* A canvas of options only: its screens come once a pick is built, which no button asks for. */
    expect(card()).toEqual({ id: "kinds", text: ["No Grouped Screens yet", "This canvas holds design options only. Its screens show up here once a pick is built into the app"], buttons: [] });

    act(() => root.unmount());
    root = createRoot(host);
    await open(SYSTEM, "design-system");
    expect(card()).toEqual({ id: "system", text: ["No Design System yet", "Claude photographs every shared part in each state and puts them here"], buttons: ["Ask Claude", "Copy Prompt"] });
    await tab("Cleanup");
    expect(card()).toEqual({ id: "cleanup", text: ["No cleanup yet", "Claude finds hand-drawn copies and look-alike parts and lists them here"], buttons: ["Ask Claude", "Copy Prompt"] });
    await onDevice("phone");
    expect(card()).toEqual({ id: "device-phone", text: ["No phone parts yet", "The Design System shows parts as your desktop screens draw them"], buttons: [] });
  });

  it("offers Build Phone Options in an exploration with no phone options", async () => {
    const MIXED = { ...OPTIONS_ONLY, flows: [{ id: "f", title: "Flow", screens: [screen("board", { device: "phone" })], edges: [] }] } as unknown as CanvasDeclaration;
    await open(MIXED, "help");
    await tab("Exploration");
    await onDevice("phone");
    expect(card()).toEqual({
      id: "explore-phone",
      text: ["No phone options in this exploration", "Options for the phone show up here, beside the others"],
      buttons: ["Ask Claude", "Copy Prompt"],
    });
  });

  it("gives a cleanup that found nothing no button", async () => {
    cleanupServed = { builtAt: "2026-11-06T00:00:00.000Z", items: [] };
    await open(SYSTEM, "design-system");
    await tab("Cleanup");
    expect(card()).toEqual({ id: "cleanup", text: ["Nothing to clean up"], buttons: [] });
  });

  it("sends only the request's id and device, and says it was sent while the session working it runs", async () => {
    await open(PLAIN, "trips");
    await onDevice("phone");
    await act(async () => button("Ask Claude").click());
    await settle();
    expect(posted).toEqual([{ request: { id: "capture-device", device: "phone" } }]);
    expect(card()?.text[1]).toBe(REQUEST_SENT);
    expect(REQUEST_SENT).toBe(
      "Sent to Claude. This can take a few minutes, so feel free to do something else. If it needs anything from you, it will ask in the chat",
    );
    expect(button("Ask Claude").disabled).toBe(true);
    /* The route still counts it as being worked: the card stays sent across its next look. */
    requestsServed = [{ id: "capture-device", device: "phone", state: "sent" }];
    await act(async () => new Promise((done) => setTimeout(done, 4200)));
    await settle();
    expect(card()?.text[1]).toBe(REQUEST_SENT);
    /* The session ended with nothing built: the button comes back. */
    requestsServed = [];
    await act(async () => new Promise((done) => setTimeout(done, 4200)));
    await settle();
    expect(card()?.text[1]).toBe("The phone layout of this canvas's screens shows up here");
    expect(button("Ask Claude").disabled).toBe(false);
  }, 15_000);

  it("with no agent listening, as the server tells: Ask Claude stays, unavailable and saying why on hover; Copy Prompt is the white button", async () => {
    agentServed = { working: false, listening: false, startedAt: null };
    await open(PLAIN, "trips");
    await tab("User Flows");
    expect(card()?.buttons).toEqual(["Ask Claude", "Copy Prompt"]);
    const ask = host.querySelector('[data-canvas-request-ask="unavailable"]');
    expect(ask?.getAttribute("aria-disabled")).toBe("true");
    /* Unavailable, not disabled: a press reaches it (its hint opens on hover) and sends nothing. */
    await act(async () => (ask as HTMLButtonElement).click());
    await settle();
    expect(posted).toEqual([]);
    agentServed = { working: false, listening: true, startedAt: null };
    for (let i = 0; i < 2; i += 1) await act(async () => new Promise((done) => setTimeout(done, 4200)));
    expect(card()?.buttons).toEqual(["Ask Claude", "Copy Prompt"]);
  });

  it("says the agent will start Explore Options with a question in the chat", async () => {
    await open(PLAIN, "trips");
    await tab("Exploration");
    await act(async () => button("Ask Claude").click());
    await settle();
    expect(posted).toEqual([{ request: { id: "explore-options", device: "desktop" } }]);
    expect(card()?.text[1]).toBe(REQUEST_SENT_EXPLORE);
    expect(REQUEST_SENT_EXPLORE).toBe("Sent to Claude. It will ask you in the chat what to explore");
  });

  it("says no agent is waiting in Hand Off's own words when the press is kept, and on a later visit too", async () => {
    listening = false;
    await open(SYSTEM, "design-system");
    await act(async () => button("Ask Claude").click());
    await settle();
    expect(card()?.text[1]).toBe(NO_AGENT_WAITING);
    expect(NO_AGENT_WAITING).toBe("Claude is not waiting on this canvas. Press Copy and paste the prompt into your chat");
    act(() => root.unmount());
    root = createRoot(host);
    requestsServed = [{ id: "build-design-system", device: "desktop", state: "kept" }];
    await open(SYSTEM, "design-system");
    expect(card()?.text[1]).toBe(NO_AGENT_WAITING);
  });

  it("copies the waiter's own prompt for the request and says Copied on itself", async () => {
    await open(PLAIN, "trips");
    await tab("User Flows");
    await act(async () => button("Copy Prompt").click());
    await settle();
    expect(clipboard).toEqual([requestPrompt({ request: { id: "build-user-flows", device: "desktop" }, canvas: "trips", declaration: PLAIN })]);
    expect(card()?.buttons).toEqual(["Ask Claude", "Copied"]);
    expect(posted).toEqual([]);
  });

  it("lets only the card take presses, and its buttons take keyboard focus", async () => {
    await open(PLAIN, "trips");
    await tab("Exploration");
    const overlay = host.querySelector("[data-canvas-empty]") as HTMLElement;
    expect(overlay.className).toContain("pointer-events-none");
    expect((overlay.firstElementChild as HTMLElement).className).toContain("pointer-events-auto");
    const primary = button("Ask Claude");
    primary.focus();
    expect(document.activeElement).toBe(primary);
    expect(primary.tabIndex).toBe(0);
  });

  it("offers Add Original under the note of a frame with no original, and sends that frame", async () => {
    await open(PLAIN, "trips");
    const switchOf = host.querySelector('[data-canvas-screen="list"] button[data-canvas-today-missing]') as HTMLButtonElement;
    await act(async () => switchOf.click());
    await settle();
    const note = host.querySelector('[data-canvas-screen="list"] [data-canvas-no-original]') as HTMLElement;
    expect([...note.querySelectorAll("p")].map((one) => one.textContent)).toEqual([
      "No original version",
      "If this screen existed before your changes, how it looked shows up here",
    ]);
    const add = [...note.querySelectorAll("button")].find((one) => one.textContent === "Add Original") as HTMLButtonElement;
    expect([...note.querySelectorAll("button")].map((one) => one.textContent)).toEqual(["Add Original", "Copy"]);
    await act(async () => add.click());
    await settle();
    expect(posted).toEqual([{ request: { id: "add-original", device: "desktop", frame: "list" } }]);
    expect(note.querySelectorAll("p")[1].textContent).toBe(REQUEST_SENT);
  });
});
