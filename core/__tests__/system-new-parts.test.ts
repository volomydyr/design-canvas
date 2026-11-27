// @vitest-environment jsdom
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { SystemManifest } from "../system";
import type { CanvasDeclaration } from "../types";

/**
 * New parts on the real Design System canvas (`CanvasView`'s own wiring): the parts a later batch added wait exactly as new
 * screens do. Their cards wear the new edge, the review row walks them under New Parts on either tab, and Approve All takes them
 * out of the queue, which takes the edges with it. The tabs are views of one canvas: no tab wears a dot.
 */
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => undefined }) }));
(globalThis as { React?: typeof React }).React = React;
const { CanvasView } = await import("../canvas-view");
const { afterSwitch } = await import("./switch-settles");

const MANIFEST: SystemManifest = {
  builtAt: "x",
  sets: ["button", "badge", "select"].map((id) => ({
    id,
    name: id,
    group: id === "button" ? "Buttons" : id === "badge" ? "Badges" : "Inputs",
    source: `components/ui/${id}.tsx`,
    blocks: [{ id: "b", title: "States", rows: [{ id: "r", label: "Default" }], columns: [{ id: "c", label: "Default" }], cells: { "b/r/c": { w: 80, h: 32, hash: id } } }],
  })),
};
const DECLARATION = { title: "Design System", system: true, flows: [] } as unknown as CanvasDeclaration;

/* The review file as the capture leaves it after a second batch: two parts it added, one whose code moved. */
let waiting: Record<string, "new" | "changed"> = {};
let approved: string[][] = [];
const answer = (body: unknown) => Promise.resolve(new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } }));
const fakeServer = async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input);
  if (url.includes("/api/design-canvas/comments")) {
    if (init?.method === "PATCH") {
      /* The route's own rule for `reviewed`: the approved ids leave the queue. */
      const { reviewed = [] } = JSON.parse(String(init.body)) as { reviewed?: string[] };
      approved.push(reviewed);
      waiting = Object.fromEntries(Object.entries(waiting).filter(([id]) => !reviewed.includes(id)));
    }
    return answer({ comments: [], waiting, viewedAt: "2026-11-09T10:00:00.000Z" });
  }
  if (url.includes("system=1")) return answer(MANIFEST);
  if (url.includes("cleanup=1")) return answer({ items: [] });
  return new Response("Not found", { status: 404 });
};

describe("new parts on the Design System canvas", () => {
  let host: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    waiting = { "system:select": "new", "system:badge": "new", "system:button": "changed" };
    approved = [];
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

  const open = async () => {
    await act(async () => root.render(createElement(CanvasView, { declaration: DECLARATION, canvas: "design-system" })));
    for (let i = 0; i < 10 && !host.querySelector("[data-canvas-review-row]"); i += 1)
      await act(async () => new Promise((done) => setTimeout(done, 10)));
  };
  const tab = () => [...host.querySelectorAll("button[aria-pressed]")].find((one) => one.textContent?.startsWith("Design System"));
  const dot = () => tab()?.querySelector('[aria-label="Something new to look at"]') ?? null;
  const row = () => host.querySelector("[data-canvas-review]");
  const count = () => row()?.querySelector('button[title="Go to this one"]')?.textContent;

  it("marks the added parts and walks them as New Parts, with no dot on the tab", async () => {
    await open();
    expect(dot()).toBeNull();
    /* Changed parts come before new ones in the walk, so the row opens on the changed part. */
    expect(row()?.getAttribute("data-canvas-review")).toBe("changed");
    expect(count()).toBe("1 of 3");
    expect([...host.querySelectorAll('[data-canvas-system-mark="new"]')]).toHaveLength(2);
    expect([...host.querySelectorAll('[data-canvas-system-mark="changed"]')]).toHaveLength(1);
    /* The kinds say parts too. */
    expect(host.querySelector('[data-canvas-review-kind="changed"]')?.getAttribute("aria-label")).toBe("Changed parts (1)");
    expect(host.querySelector('[data-canvas-review-kind="new"]')?.getAttribute("aria-label")).toBe("New parts (2)");
    await act(async () => (host.querySelector('[data-canvas-review-kind="new"]') as HTMLButtonElement).click());
    for (let i = 0; i < 6; i += 1) await act(async () => new Promise((done) => setTimeout(done, 10)));
    await afterSwitch(host);
    expect(row()?.getAttribute("data-canvas-review")).toBe("new");
    expect(count()).toBe("2 of 3");
  });

  it("keeps the row on the Cleanup tab, and Next goes to the parts on the Design System, with no hint on the way", async () => {
    await open();
    const cleanupTab = [...host.querySelectorAll("button[aria-pressed]")].find((one) => one.textContent?.startsWith("Cleanup")) as HTMLButtonElement;
    await act(async () => cleanupTab.click());
    for (let i = 0; i < 6; i += 1) await act(async () => new Promise((done) => setTimeout(done, 10)));
    await afterSwitch(host);
    expect(cleanupTab.getAttribute("aria-pressed")).toBe("true");
    expect(count()).toBe("1 of 3");
    const next = row()?.querySelector('button[aria-label="Next"]');
    await act(async () => next?.dispatchEvent(new MouseEvent("pointerover", { bubbles: true, relatedTarget: document.body })));
    for (let i = 0; i < 6; i += 1) await act(async () => new Promise((done) => setTimeout(done, 10)));
    await afterSwitch(host);
    expect(document.querySelector('[role="tooltip"][data-open="true"]')).toBeNull();
    expect(row()?.textContent).not.toContain("Next:");
    await act(async () => (row()?.querySelector('button[aria-label="Next"]') as HTMLButtonElement).click());
    for (let i = 0; i < 6; i += 1) await act(async () => new Promise((done) => setTimeout(done, 10)));
    await afterSwitch(host);
    expect(tab()?.getAttribute("aria-pressed")).toBe("true");
    expect(row()?.getAttribute("data-canvas-review")).toBe("new");
    expect(count()).toBe("2 of 3");
  });

  it("Mark All Seen clears the new parts: their edges, and the row moves on to the changed part", async () => {
    await open();
    await act(async () => (host.querySelector('[data-canvas-review-kind="new"]') as HTMLButtonElement).click());
    for (let i = 0; i < 6; i += 1) await act(async () => new Promise((done) => setTimeout(done, 10)));
    await afterSwitch(host);
    const approve = [...(row()?.querySelectorAll("button") ?? [])].find((one) => one.textContent === "Mark All Seen") as HTMLButtonElement;
    await act(async () => approve.click());
    for (let i = 0; i < 10 && host.querySelector('[data-canvas-system-mark="new"]'); i += 1)
      await act(async () => new Promise((done) => setTimeout(done, 10)));
    /* Its undo window first, as Approve All's: the parts are out of the review and their edges gone, nothing written yet. */
    expect(host.querySelector('[data-canvas-system-mark="new"]')).toBeNull();
    expect(host.querySelector("[data-canvas-undo]")?.textContent).toBe("Marked Seen 2Undo");
    expect(approved).toEqual([]);
    for (let i = 0; i < 40 && approved.length === 0; i += 1) await act(async () => new Promise((done) => setTimeout(done, 100)));
    expect(approved.map((ids) => [...ids].sort())).toEqual([["system:badge", "system:select"]]);
    for (let i = 0; i < 10 && !row(); i += 1) await act(async () => new Promise((done) => setTimeout(done, 50)));
    expect(row()?.getAttribute("data-canvas-review")).toBe("changed");
    expect(count()).toBe("1 of 1");
  });

  it("Undo in Mark All Seen's window puts the new parts back and writes nothing", { timeout: 15_000 }, async () => {
    await open();
    await act(async () => (host.querySelector('[data-canvas-review-kind="new"]') as HTMLButtonElement).click());
    for (let i = 0; i < 6; i += 1) await act(async () => new Promise((done) => setTimeout(done, 10)));
    await afterSwitch(host);
    const approve = [...(row()?.querySelectorAll("button") ?? [])].find((one) => one.textContent === "Mark All Seen") as HTMLButtonElement;
    await act(async () => approve.click());
    await act(async () => (host.querySelector("[data-canvas-undo] button") as HTMLButtonElement).click());
    for (let i = 0; i < 40 && !row(); i += 1) await act(async () => new Promise((done) => setTimeout(done, 50)));
    expect([...host.querySelectorAll('[data-canvas-system-mark="new"]')]).toHaveLength(2);
    await act(async () => new Promise((done) => setTimeout(done, 3300)));
    expect(approved).toEqual([]);
  });
});
