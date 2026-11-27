// @vitest-environment jsdom
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { CanvasComment, CanvasDeclaration, CanvasScreen } from "../types";

/**
 * A note opened from the review row opens its box when the camera has landed on it (`whenLanded`), never on a clock: with the
 * display's frames held back (a busy page), time passing alone does not open it; the frames that finish the glide do.
 */
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => undefined }) }));
(globalThis as { React?: typeof React }).React = React;
const { CanvasView } = await import("../canvas-view");
const { until } = await import("./switch-settles");

const screen = (id: string) => ({ id, label: id, route: `/${id}`, kind: "Pages" }) as CanvasScreen;
const IDS = ["home", "list", "detail"];
const DECLARATION = { title: "Trips", note: "n", viewport: { w: 1440, h: 900 }, frameScale: 0.8, flows: [{ id: "f", title: "Flow", screens: IDS.map(screen), edges: [] }] } as unknown as CanvasDeclaration;
const SHOTS = IDS.map((screenId) => ({ screenId, url: `/${screenId}`, file: `${screenId}.png`, w: 1440, h: 900, bytes: 1, capturedAt: "2026-11-10T10:00:00.000Z", claims: [], stable: true, tries: 1, hash: screenId }));
const WORKED = (id: string, screenId: string) =>
  ({
    id,
    flowId: "f",
    screenId,
    label: screenId,
    route: `/${screenId}`,
    state: null,
    region: { xPct: 10, yPct: 10, wPct: 20, hPct: 20 },
    image: "",
    note: `words of ${id}`,
    createdAt: "2026-11-10T09:00:00.000Z",
    handedOffAt: "2026-11-10T09:05:00.000Z",
    consumedAt: "2026-11-10T09:30:00.000Z",
    answer: { text: `done ${id}`, at: "2026-11-10T09:30:00.000Z" },
  }) as CanvasComment;

describe("a note's box and the camera's landing", () => {
  let host: HTMLDivElement;
  let root: Root;
  let held: boolean;
  let queue: FrameRequestCallback[];
  const answer = (body: unknown) => new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    held = false;
    queue = [];
    /* The display's frames: run on their own until `held`, then only by `frames()`. */
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
      queue.push(callback);
      if (!held) setTimeout(() => runFrame(), 16);
      return queue.length;
    });
    vi.stubGlobal("cancelAnimationFrame", () => undefined);
    const comments = [WORKED("c1", "home"), WORKED("c2", "detail")];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("replies=1")) return answer({ replies: [] });
        if (url.includes("/api/design-canvas/comments")) return answer({ comments, waiting: {}, viewedAt: "2026-11-10T08:00:00.000Z" });
        if (url.includes("/api/design-canvas/shots") && !url.includes("system=1") && !url.includes("cleanup=1")) return answer({ shots: SHOTS });
        return new Response("Not found", { status: 404 });
      }),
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
  const runFrame = () => {
    const due = queue;
    queue = [];
    for (const callback of due) callback(performance.now());
  };
  const wait = (ms: number) => act(async () => new Promise((done) => setTimeout(done, ms)));
  const settle = async () => {
    for (let i = 0; i < 6; i += 1) await wait(10);
  };
  const openBox = () => host.querySelector("[data-canvas-pin-open]")?.getAttribute("data-canvas-pin-open") ?? null;

  it("waits for the glide's last frame, however long the page takes to paint it", async () => {
    await act(async () => root.render(createElement(CanvasView, { declaration: DECLARATION, canvas: "trips" })));
    await until(() => host.querySelector('[data-canvas-review] button[title="Go to this one"]'));
    await settle();
    expect(openBox()).toBeNull();

    /* The page stops painting: the glide's frames are held back while time passes. */
    held = true;
    await act(async () => (host.querySelector('[data-canvas-review] button[title="Go to this one"]') as HTMLButtonElement).click());
    await wait(900);
    expect(openBox()).toBeNull();

    /* The frames come: the glide runs its course and lands, and the box opens then. */
    held = false;
    await until(() => {
      void act(() => runFrame());
      return openBox();
    });
    expect(openBox()).toBe("c1");
  });
});
