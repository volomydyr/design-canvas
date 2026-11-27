// @vitest-environment jsdom
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { CanvasComment, CanvasDeclaration, CanvasScreen } from "../types";

/**
 * The review row walks one kind at a time: comments, then changed screens, then new screens, and inside a kind tab by tab and
 * device by device. Next stays inside a kind until it is finished on every tab and device; the row's counter is the place among
 * all the review's items, and the bar's color and marked kind say which kind is current. Next carries no hint. The kinds stand
 * in that order, each with what is left of it.
 */
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => undefined }) }));
(globalThis as { React?: typeof React }).React = React;
const { CanvasView } = await import("../canvas-view");
const { afterSwitch } = await import("./switch-settles");

const screen = (id: string, extra: Partial<CanvasScreen> = {}) => ({ id, label: id, route: `/${id}`, kind: "Pages", ...extra }) as CanvasScreen;
const IDS = ["home", "list", "detail", "home--phone", "list--phone", "detail--phone"];
const DECLARATION = {
  title: "Trips",
  note: "n",
  viewport: { w: 1440, h: 900 },
  devices: { phone: { w: 390, h: 844 } },
  frameScale: 0.8,
  flows: [{ id: "f", title: "Flow", screens: IDS.map((id) => screen(id, id.endsWith("--phone") ? { device: "phone" } : {})), edges: [] }],
} as unknown as CanvasDeclaration;
const SHOTS = IDS.map((screenId) => ({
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

describe("the review row walks one kind at a time", { timeout: 30_000 }, () => {
  let host: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    comments = [worked("c1", "home--phone"), worked("c2", "home")];
    waiting = { list: "changed", "list--phone": "changed", detail: "new", "detail--phone": "new" };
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
  const row = () => host.querySelector("[data-canvas-review]");
  const count = () => row()?.querySelector('button[title="Go to this one"]')?.textContent;
  const kind = () => row()?.getAttribute("data-canvas-review");
  const left = () => [...host.querySelectorAll("[data-canvas-review-kind]")].map((one) => `${one.getAttribute("data-canvas-review-kind")} ${one.querySelector("[data-canvas-review-kind-count]")?.textContent}`);
  const device = () => host.querySelector('[data-canvas-device][aria-pressed="true"]')?.getAttribute("data-canvas-device");
  const hint = async () => {
    const next = row()?.querySelector('button[aria-label="Next"]');
    await act(async () => next?.dispatchEvent(new MouseEvent("pointerover", { bubbles: true, relatedTarget: document.body })));
    await settle();
    const said = document.querySelector('[role="tooltip"][data-open="true"]')?.textContent ?? null;
    await act(async () => next?.dispatchEvent(new MouseEvent("pointerout", { bubbles: true, relatedTarget: document.body })));
    await settle();
    return said;
  };
  const next = async () => {
    await act(async () => (row()?.querySelector('button[aria-label="Next"]') as HTMLButtonElement).click());
    await settle();
  };

  it("keeps Next inside a kind until it is done on every device, and the counter counts the whole review", async () => {
    await open();
    const seen: Array<[string | null | undefined, string | null | undefined, string | null | undefined, string | null]> = [];
    for (let i = 0; i < 6; i += 1) {
      seen.push([count(), kind(), device(), await hint()]);
      await next();
    }
    expect(seen).toEqual([
      ["1 of 6", "comments", "desktop", null],
      ["2 of 6", "comments", "phone", null],
      ["3 of 6", "changed", "desktop", null],
      ["4 of 6", "changed", "phone", null],
      ["5 of 6", "new", "desktop", null],
      ["6 of 6", "new", "phone", null],
    ]);
    /* Past the last kind, Next goes round to the first. */
    expect(count()).toBe("1 of 6");
  });

  it("opens no hint on Next, even when Next leaves the kind", async () => {
    comments = [worked("c2", "home")];
    waiting = { list: "changed" };
    await open();
    expect(count()).toBe("1 of 2");
    expect(await hint()).toBeNull();
  });

  it("stands the three kinds in the walking order, comments, changed, new, whichever is current, each with what is left", async () => {
    waiting = { list: "changed", detail: "new", "detail--phone": "new" };
    await open();
    expect(kind()).toBe("comments");
    expect(left()).toEqual(["comments 2", "changed 1", "new 2"]);
    await act(async () => (host.querySelector('[data-canvas-review-kind="new"]') as HTMLButtonElement).click());
    await settle();
    expect(kind()).toBe("new");
    expect(count()).toBe("4 of 5");
    expect(left()).toEqual(["comments 2", "changed 1", "new 2"]);
  });

  it("Approve All on one kind leaves the others, and the row starts again on the first kind left", async () => {
    await open();
    expect(count()).toBe("1 of 6");
    await act(async () => (host.querySelector('[data-canvas-review-kind="changed"]') as HTMLButtonElement).click());
    await settle();
    expect(kind()).toBe("changed");
    expect(count()).toBe("3 of 6");
    /* Mark All Seen on changed screens marks them reviewed on the server; the fake answers with what is left. */
    waiting = { detail: "new", "detail--phone": "new" };
    const approve = [...(row()?.querySelectorAll("button") ?? [])].find((one) => one.textContent === "Mark All Seen") as HTMLButtonElement;
    await act(async () => approve.click());
    await settle();
    expect(row()?.getAttribute("data-canvas-review")).toBe("comments");
    expect(left()).toEqual(["comments 2", "changed 0", "new 2"]);
  });
});
