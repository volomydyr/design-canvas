// @vitest-environment jsdom
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { SystemManifest } from "../system";
import type { CanvasDeclaration, CanvasRegistry, CanvasScreen } from "../types";

/**
 * The switcher's mark for another canvas follows what waits there, at once: parts marked seen on the Design System take the
 * dot away on every other canvas without a reload, also while this canvas's agent works (its round holds this canvas's own data,
 * never the other canvases' marks), and a part that arrives later brings it back.
 */
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => undefined }) }));
(globalThis as { React?: typeof React }).React = React;
const { CanvasView } = await import("../canvas-view");
const { markReviewed } = await import("../comments-client");

const screen = (id: string) => ({ id, label: id, route: `/${id}`, kind: "Pages" }) as CanvasScreen;
const TEAMS = { title: "Teams", note: "n", viewport: { w: 1440, h: 900 }, flows: [{ id: "f", title: "Flow", screens: [screen("home")], edges: [] }] } as unknown as CanvasDeclaration;
const SYSTEM = { title: "Design System", system: true, flows: [] } as unknown as CanvasDeclaration;
const CANVASES = { "design-system": SYSTEM, teams: TEAMS } as unknown as CanvasRegistry;
const MANIFEST: SystemManifest = {
  builtAt: "x",
  sets: ["button", "badge"].map((id) => ({
    id,
    name: id,
    group: "Parts",
    source: `components/ui/${id}.tsx`,
    blocks: [{ id: "b", title: "States", rows: [{ id: "r", label: "Default" }], columns: [{ id: "c", label: "Default" }], cells: { "b/r/c": { w: 80, h: 32, hash: id } } }],
  })),
};
const SHOT = { screenId: "home", url: "/home", file: "home.png", w: 1440, h: 900, bytes: 1, capturedAt: "2026-11-10T10:00:00.000Z", claims: [], stable: true, tries: 1, hash: "h" };

/* What waits on the Design System, as its review file holds it. */
let systemWaiting: Record<string, "new" | "changed"> = {};
const answer = (body: unknown) => Promise.resolve(new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } }));
const fakeServer = async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input);
  const system = url.includes("canvas=design-system");
  if (url.includes("/api/design-canvas/agent"))
    /* The agent works on this canvas: its round holds this canvas's data from the opening on. */
    return answer(system ? {} : { working: true, startedAt: "2026-11-10T10:00:00.000Z", step: { text: "Working" } });
  if (url.includes("/api/design-canvas/comments")) {
    if (url.includes("replies=1")) return answer({ replies: [] });
    if (url.includes("requests=1")) return answer({ requests: [] });
    if (system && init?.method === "PATCH") {
      const { reviewed = [] } = JSON.parse(String(init.body)) as { reviewed?: string[] };
      systemWaiting = Object.fromEntries(Object.entries(systemWaiting).filter(([id]) => !reviewed.includes(id)));
    }
    return answer({ comments: [], waiting: system ? systemWaiting : {}, viewedAt: "2026-11-09T10:00:00.000Z" });
  }
  if (url.includes("system=1")) return answer(MANIFEST);
  if (url.includes("cleanup=1")) return answer({ items: [] });
  if (url.includes("mapped=1")) return answer({ mapped: false });
  if (url.includes("/api/design-canvas/shots")) return answer({ shots: [SHOT] });
  return new Response("Not found", { status: 404 });
};

describe("the switcher's mark for another canvas", () => {
  let host: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    systemWaiting = { "system:button": "new", "system:badge": "changed" };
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

  const dot = () => host.querySelector("[data-canvas-switcher-dot]");
  const wait = async (until: () => boolean, ms = 1500) => {
    for (let spent = 0; spent < ms && !until(); spent += 20) await act(async () => new Promise((done) => setTimeout(done, 20)));
  };
  const open = async () => {
    await act(async () => root.render(createElement(CanvasView, { declaration: TEAMS, canvas: "teams", canvases: CANVASES })));
    await wait(() => dot() !== null);
  };

  it("goes the moment the Design System's parts are marked seen, while this canvas's agent works", async () => {
    await open();
    expect(dot()).not.toBeNull();
    /* The write the Design System's Mark All Seen makes, landing after the reviewer moved to this canvas. */
    await act(async () => {
      await markReviewed("design-system", ["system:button", "system:badge"]);
    });
    await wait(() => dot() === null, 300);
    expect(dot()).toBeNull();
    /* Open, the list names no canvas waiting either. */
    const button = host.querySelector<HTMLButtonElement>('button[aria-expanded]');
    await act(async () => button?.click());
    await wait(() => host.querySelector('[role="menu"]') !== null, 300);
    expect(host.querySelector('[data-canvas-switcher-waiting="design-system"]')).toBeNull();
  });

  it("follows a change written elsewhere at its next look, and comes back when a part arrives, while this canvas's agent works", { timeout: 20_000 }, async () => {
    await open();
    expect(dot()).not.toBeNull();
    /* Marked seen from another tab: nothing in this page tells, so the next look reads it. */
    systemWaiting = {};
    await wait(() => dot() === null, 6000);
    expect(dot()).toBeNull();
    systemWaiting = { "system:badge": "new" };
    await wait(() => dot() !== null, 6000);
    expect(dot()).not.toBeNull();
  });
});
