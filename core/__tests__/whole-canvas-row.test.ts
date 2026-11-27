// @vitest-environment jsdom
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { CanvasComment, CanvasDeclaration, CanvasScreen } from "../types";

/**
 * The tabs and the devices are views of one canvas, so the review row is the whole canvas's: it counts what waits on every tab
 * and every device, each item once, and stepping goes to each item, switching tab and device as needed. Next carries no hint,
 * wherever the next item is. No tab and no device button wears a dot.
 */
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => undefined }) }));
(globalThis as { React?: typeof React }).React = React;
const { CanvasView } = await import("../canvas-view");
const { afterSwitch } = await import("./switch-settles");

const screen = (id: string, extra: Partial<CanvasScreen> = {}) => ({ id, label: id, route: `/${id}`, kind: "Pages", ...extra }) as CanvasScreen;
/* `home` and `list` are drawn on Grouped Screens and User Flows; `detail` and `detail--phone` on User Flows only. */
const DECLARATION = {
  title: "Trips",
  note: "n",
  viewport: { w: 1440, h: 900 },
  devices: { phone: { w: 390, h: 844 } },
  frameScale: 0.8,
  flows: [
    {
      id: "f",
      title: "Flow",
      screens: [
        screen("home"),
        screen("list"),
        screen("detail", { flowOnly: true }),
        screen("home--phone", { device: "phone" }),
        screen("detail--phone", { device: "phone", flowOnly: true }),
      ],
      /* A journey: a flow with no edges is drawn under Grouped Screens only (`isJourney`). */
      edges: [
        { from: "home", to: "list", label: "Presses Trips" },
        { from: "list", to: "detail", label: "Presses a trip" },
        { from: "home--phone", to: "detail--phone", label: "Presses a trip" },
      ],
    },
  ],
} as unknown as CanvasDeclaration;
const SHOTS = ["home", "list", "detail", "home--phone", "detail--phone"].map((screenId) => ({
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

describe("one review row for the whole canvas", () => {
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

  const wait = (ms: number) => act(async () => new Promise((done) => setTimeout(done, ms)));
  const settle = async () => {
    for (let i = 0; i < 6; i += 1) await wait(10);
    await afterSwitch(host);
  };
  const open = async () => {
    await act(async () => root.render(createElement(CanvasView, { declaration: DECLARATION, canvas: "trips" })));
    await settle();
  };
  const tabButton = (label: string) =>
    [...host.querySelectorAll<HTMLButtonElement>("[data-canvas-toolbar] button[aria-pressed]")].find((one) => one.textContent === label);
  const tabOn = () =>
    [...host.querySelectorAll("[data-canvas-toolbar] button[aria-pressed='true']:not([data-canvas-device])")].map((one) => one.textContent)[0];
  const deviceOn = () => host.querySelector('[data-canvas-device][aria-pressed="true"]')?.getAttribute("data-canvas-device");
  const row = () => host.querySelector("[data-canvas-review]");
  const count = () => row()?.querySelector('button[title="Go to this one"]')?.textContent;
  /** Hovers Next, reads the hint that opens (null when none does), and moves the pointer away again. */
  const nextLine = async () => {
    const next = row()?.querySelector('button[aria-label="Next"]');
    await act(async () => next?.dispatchEvent(new MouseEvent("pointerover", { bubbles: true, relatedTarget: document.body })));
    await settle();
    const said = document.querySelector('[role="tooltip"][data-open="true"]')?.textContent ?? null;
    await act(async () => next?.dispatchEvent(new MouseEvent("pointerout", { bubbles: true, relatedTarget: document.body })));
    await settle();
    return said;
  };
  const hoverNext = nextLine;
  const openPin = () => host.querySelector("[data-canvas-pin-open]")?.getAttribute("data-canvas-pin-open") ?? null;
  const press = async (label: string) => {
    await act(async () => (row()?.querySelector(`button[aria-label="${label}"]`) as HTMLButtonElement).click());
    await afterSwitch(host);
    await wait(400);
  };
  const click = async (button: HTMLButtonElement | undefined | null) => {
    await act(async () => button?.click());
    await settle();
  };

  it("puts no dot on any tab or device button while something waits on every tab and device", async () => {
    waiting = { home: "new", "home--phone": "changed" };
    comments = [worked("c1", "detail"), worked("c2", "detail--phone")];
    await open();
    const buttons = [...host.querySelectorAll("[data-canvas-toolbar] button[aria-pressed]")];
    /* The views, then the devices, then Comment. */
    expect(buttons.map((one) => one.textContent || one.getAttribute("data-canvas-device"))).toEqual([
      "Grouped Screens",
      "User Flows",
      "Exploration",
      "desktop",
      "tablet",
      "phone",
      "Comment",
    ]);
    for (const button of buttons) expect(button.querySelector('[aria-label="Something new to look at"], span.rounded-full')).toBeNull();
    /* The row counts all of it, and starts at its first item: the comments come first. */
    expect(row()).not.toBeNull();
    expect(count()).toBe("1 of 4");
    expect(host.querySelector('[data-canvas-review-kind="comments"]')?.getAttribute("aria-label")).toBe("Comments (2)");
    expect(host.querySelector('[data-canvas-review-kind="changed"]')?.getAttribute("aria-label")).toBe("Changed screens (1)");
    expect(host.querySelector('[data-canvas-review-kind="new"]')?.getAttribute("aria-label")).toBe("New screens (1)");
  });

  it("counts a comment on a User Flows frame while Grouped Screens is in view, and Next goes there", async () => {
    comments = [worked("c1", "list"), worked("c2", "detail")];
    await open();
    expect(tabOn()).toBe("Grouped Screens");
    expect(count()).toBe("1 of 2");
    expect(await nextLine()).toBeNull();
    await press("Next");
    expect(tabOn()).toBe("User Flows");
    expect(deviceOn()).toBe("desktop");
    expect(count()).toBe("2 of 2");
    expect(openPin()).toBe("c2");
    /* The next one, on `list`, was written before comments recorded their tab: it lives on the first tab that draws its screen,
       Grouped Screens, though User Flows draws the screen too, so the row goes back there. */
    expect(await nextLine()).toBeNull();
    await press("Next");
    expect(tabOn()).toBe("Grouped Screens");
    expect(openPin()).toBe("c1");
  });

  it("switches tab and device together, with no hint on Next", async () => {
    comments = [worked("c1", "list"), worked("c2", "detail--phone")];
    await open();
    expect(await nextLine()).toBeNull();
    await press("Next");
    expect(tabOn()).toBe("User Flows");
    expect(deviceOn()).toBe("phone");
    expect(openPin()).toBe("c2");
    /* Back to the desktop, and to Grouped Screens, where the comment on `list` lives (`commentShownAt`). */
    expect(await nextLine()).toBeNull();
  });

  it("counts a screen drawn on two tabs once, and shows it on the tab in view", async () => {
    waiting = { home: "new" };
    await open();
    expect(count()).toBe("1 of 1");
    await click(tabButton("User Flows"));
    expect(tabOn()).toBe("User Flows");
    expect(count()).toBe("1 of 1");
    expect(row()?.getAttribute("data-canvas-review")).toBe("new");
    expect(await nextLine()).toBeNull();
    await click(row()?.querySelector<HTMLButtonElement>('button[title="Go to this one"]'));
    expect(tabOn()).toBe("User Flows");
  });

  it("names no place while the next item is in view", async () => {
    comments = [worked("c1", "home"), worked("c2", "list")];
    await open();
    expect(count()).toBe("1 of 2");
    expect(await nextLine()).toBeNull();
    await press("Next");
    expect(tabOn()).toBe("Grouped Screens");
    expect(openPin()).toBe("c2");
    expect(await nextLine()).toBeNull();
  });

  it("says where the next item is nowhere: not in the row, not in a hint on Next", async () => {
    comments = [worked("c1", "list"), worked("c2", "detail--phone")];
    await open();
    expect(row()?.textContent).not.toContain("Next:");
    expect(await hoverNext()).toBeNull();
  });

  it("opens no hint on Next while the next item is in view", async () => {
    comments = [worked("c1", "home"), worked("c2", "list")];
    await open();
    expect(await hoverNext()).toBeNull();
  });

  it("starts at its first item whatever the tab or device in view, until the reviewer steps", async () => {
    /* The queue: the phone's `home` (Grouped Screens, phone), then `detail` (User Flows, desktop). */
    comments = [worked("c1", "home--phone"), worked("c2", "detail")];
    await open();
    expect(count()).toBe("1 of 2");
    expect(await nextLine()).toBeNull();
    for (const tab of ["User Flows", "Exploration", "Grouped Screens"]) {
      await click(tabButton(tab));
      expect(count()).toBe("1 of 2");
    }
  });
});
