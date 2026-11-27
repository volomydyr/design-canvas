// @vitest-environment jsdom
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { CanvasComment, CanvasDeclaration, CanvasScreen } from "../types";

/**
 * The devices are views of one canvas for review: the review row counts and steps every device's frames, one kind at a time
 * (comments, then changed screens, then new screens) and inside a kind device by device (desktop, tablet, phone), and stepping
 * onto another device switches to it. The device buttons are only views, so none wears a dot.
 */
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => undefined }) }));
(globalThis as { React?: typeof React }).React = React;
const { CanvasView, reviewQueue } = await import("../canvas-view");
const { afterSwitch } = await import("./switch-settles");

const screen = (id: string, extra: Partial<CanvasScreen> = {}) => ({ id, label: id, route: `/${id}`, kind: "Pages", ...extra }) as CanvasScreen;
const DECLARATION = {
  title: "Trips",
  note: "n",
  viewport: { w: 1440, h: 900 },
  devices: { phone: { w: 390, h: 844 } },
  frameScale: 0.8,
  flows: [
    { id: "f", title: "Flow", screens: [screen("home"), screen("list"), screen("home--phone", { device: "phone" }), screen("list--phone", { device: "phone" })], edges: [] },
  ],
} as unknown as CanvasDeclaration;
const SHOTS = ["home", "list", "home--phone", "list--phone"].map((screenId) => ({
  screenId,
  url: `/${screenId}`,
  file: `${screenId}.png`,
  w: screenId.endsWith("--phone") ? 390 : 1440,
  h: screenId.endsWith("--phone") ? 844 : 900,
  bytes: 1,
  capturedAt: "2026-11-10T10:00:00.000Z",
  claims: [],
  stable: true,
  tries: 1,
  hash: screenId,
}));
/** A note the agent has worked: ready for the reviewer to close. */
const worked = (id: string, screenId: string) =>
  ({
    id,
    flowId: "f",
    screenId,
    label: screenId,
    route: `/${screenId}`,
    state: null,
    region: { xPct: 10, yPct: 10, wPct: 20, hPct: 20 },
    image: "",
    note: "Tighter",
    createdAt: "2026-11-10T09:00:00.000Z",
    consumedAt: "2026-11-10T09:30:00.000Z",
  }) as CanvasComment;

let comments: CanvasComment[] = [];
let waiting: Record<string, "new" | "changed"> = {};
const answer = (body: unknown) => Promise.resolve(new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } }));
const fakeServer = async (input: RequestInfo | URL) => {
  const url = String(input);
  if (url.includes("/api/design-canvas/comments")) return answer({ comments, waiting, viewedAt: "2026-11-10T08:00:00.000Z" });
  if (url.includes("/api/design-canvas/shots") && !url.includes("system=1") && !url.includes("cleanup=1")) return answer({ shots: SHOTS });
  return new Response("Not found", { status: 404 });
};

describe("one review queue across the devices", () => {
  let host: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    comments = [];
    waiting = {};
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
  const open = async () => {
    await act(async () => root.render(createElement(CanvasView, { declaration: DECLARATION, canvas: "trips" })));
    await settle();
  };
  const deviceButton = (one: string) => host.querySelector(`[data-canvas-device="${one}"]`);
  const dotOn = (one: string) => deviceButton(one)?.querySelector('[aria-label="Something new to look at"]') ?? null;
  const pressed = () => host.querySelector('[data-canvas-device][aria-pressed="true"]')?.getAttribute("data-canvas-device");
  const row = () => host.querySelector("[data-canvas-review]");
  const count = () => row()?.querySelector('button[title="Go to this one"]')?.textContent;
  const press = async (label: string) => {
    await act(async () => (row()?.querySelector(`button[aria-label="${label}"]`) as HTMLButtonElement).click());
    await settle();
  };

  it("counts the comments on every device and steps from the last desktop one onto the phone", async () => {
    comments = [worked("c1", "home"), worked("c2", "home--phone")];
    await open();
    expect(pressed()).toBe("desktop");
    expect(row()?.getAttribute("data-canvas-review")).toBe("comments");
    expect(count()).toBe("1 of 2");
    await act(async () => (row()?.querySelector('button[title="Go to this one"]') as HTMLButtonElement).click());
    await settle();
    expect(pressed()).toBe("desktop");
    await press("Next");
    expect(pressed()).toBe("phone");
    expect(count()).toBe("2 of 2");
    /* The phone's comment is the one opened, on the phone's frame. */
    expect(host.querySelector('[data-canvas-screen="home--phone"]')).not.toBeNull();
    /* And back across. */
    await press("Previous");
    expect(pressed()).toBe("desktop");
    expect(count()).toBe("1 of 2");
  });

  it("walks one kind at a time: the desktop's comment, then the new screens device by device", async () => {
    waiting = { "list--phone": "new", list: "new" };
    comments = [worked("c1", "home")];
    await open();
    expect(count()).toBe("1 of 3");
    await act(async () => (row()?.querySelector('button[title="Go to this one"]') as HTMLButtonElement).click());
    await settle();
    expect(pressed()).toBe("desktop");
    await press("Next");
    expect(row()?.getAttribute("data-canvas-review")).toBe("new");
    expect(count()).toBe("2 of 3");
    expect(pressed()).toBe("desktop");
    await press("Next");
    expect(row()?.getAttribute("data-canvas-review")).toBe("new");
    expect(count()).toBe("3 of 3");
    expect(pressed()).toBe("phone");
  });

  it("Approve All takes the comments of every device", async () => {
    comments = [worked("c1", "home"), worked("c2", "home--phone")];
    await open();
    const approve = [...(row()?.querySelectorAll("button") ?? [])].find((one) => one.textContent === "Approve All") as HTMLButtonElement;
    await act(async () => approve.click());
    expect(host.querySelector("[data-canvas-undo]")?.textContent).toContain("Approved 2");
  });

  it("dots no device while a phone item waits: the row on the desktop counts it, and Next opens no hint", async () => {
    waiting = { "list--phone": "changed" };
    await open();
    for (const one of ["desktop", "tablet", "phone"]) expect(dotOn(one)).toBeNull();
    expect(pressed()).toBe("desktop");
    expect(count()).toBe("1 of 1");
    /* Next hovered: its hint opens, or none does. */
    const hint = async () => {
      const next = row()?.querySelector('button[aria-label="Next"]');
      await act(async () => next?.dispatchEvent(new MouseEvent("pointerover", { bubbles: true, relatedTarget: document.body })));
      await settle();
      const said = document.querySelector('[role="tooltip"][data-open="true"]')?.textContent ?? null;
      await act(async () => next?.dispatchEvent(new MouseEvent("pointerout", { bubbles: true, relatedTarget: document.body })));
      await settle();
      return said;
    };
    expect(await hint()).toBeNull();
    expect(row()?.textContent).not.toContain("Next:");
    await press("Next");
    expect(pressed()).toBe("phone");
    expect(await hint()).toBeNull();
  });

  it("dots no device for a comment ready to review on the phone", async () => {
    comments = [worked("c2", "home--phone")];
    await open();
    for (const one of ["desktop", "tablet", "phone"]) expect(dotOn(one)).toBeNull();
    expect(count()).toBe("1 of 1");
  });

  it("shows the row on a device with no screens, and Next goes to the desktop comment", async () => {
    comments = [worked("c1", "home")];
    const desktopOnly = {
      ...DECLARATION,
      flows: [{ id: "f", title: "Flow", screens: [screen("home"), screen("list")], edges: [] }],
    } as unknown as CanvasDeclaration;
    await act(async () => root.render(createElement(CanvasView, { declaration: desktopOnly, canvas: "trips" })));
    await settle();
    await act(async () => (deviceButton("phone") as HTMLButtonElement).click());
    await settle();
    expect(pressed()).toBe("phone");
    expect(host.querySelector('[data-canvas-empty="device-phone"]')).not.toBeNull();
    expect(count()).toBe("1 of 1");
    await press("Next");
    expect(pressed()).toBe("desktop");
    expect(host.querySelector('[data-canvas-screen="home"]')).not.toBeNull();
  });

  it("dots no device when nothing waits", async () => {
    /* A note the agent has not worked yet is not the reviewer's to close. */
    comments = [{ ...worked("c3", "home--phone"), consumedAt: null }];
    await open();
    expect(row()).toBeNull();
    for (const one of ["desktop", "tablet", "phone"]) expect(dotOn(one)).toBeNull();
  });
});

describe("the queue's order", () => {
  it("is kind by kind (comments, changed, new), and inside a kind tab by tab, device by device on each", () => {
    const device = (id: string) => (id.endsWith("--phone") ? "phone" : id.endsWith("--tablet") ? "tablet" : "desktop");
    /* `f…` screens are drawn on User Flows only, `x…` on Exploration, the rest on Grouped Screens and User Flows. */
    const spotOf = (id: string) =>
      id === "gone"
        ? null
        : {
            tabs: id.startsWith("f") ? ["flows" as const] : id.startsWith("x") ? ["explore" as const] : ["kinds" as const, "flows" as const],
            device: device(id),
          };
    const queue = reviewQueue({
      fresh: ["a--phone", "a", "xa", "gone"],
      changed: ["b--tablet", "b", "fb"],
      comments: [worked("c1", "c--phone"), worked("c2", "c"), worked("c3", "fc--phone")],
      tabs: ["kinds", "flows", "explore"],
      spotOf,
    });
    expect(queue.map((item) => (item.kind === "comment" ? `comment:${item.comment.screenId}` : `${item.kind}:${item.screenId}`))).toEqual([
      "comment:c",
      "comment:c--phone",
      "comment:fc--phone",
      "changed:b",
      "changed:b--tablet",
      "changed:fb",
      "new:a",
      "new:a--phone",
      "new:xa",
    ]);
  });
});
