// @vitest-environment jsdom
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { CanvasComment, CanvasDeclaration, CanvasScreen } from "../types";

/**
 * The review row's handling of notes:
 *   - a note holding the agent's question waits on the reviewer, so it is among the comments to review, first among them, and its box is
 *     opened from there; Approve All never takes it (it is answered, not approved), nor a worked note whose answer offers options;
 *   - a note worked by removing its frame is closed with it: not counted, not drawn, never opened, a record from an earlier page
 *     included;
 *   - the Hand Off button counts neither a note whose question waits nor a worked one.
 */
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => undefined }) }));
(globalThis as { React?: typeof React }).React = React;
const { CanvasView, reviewQueue } = await import("../canvas-view");
const { settled, until } = await import("./switch-settles");

const screen = (id: string) => ({ id, label: id, route: `/${id}`, kind: "Pages" }) as CanvasScreen;
const IDS = ["home", "list", "detail"];
const DECLARATION = { title: "Trips", note: "n", viewport: { w: 1440, h: 900 }, frameScale: 0.8, flows: [{ id: "f", title: "Flow", screens: IDS.map(screen), edges: [] }] } as unknown as CanvasDeclaration;
const SHOTS = IDS.map((screenId) => ({ screenId, url: `/${screenId}`, file: `${screenId}.png`, w: 1440, h: 900, bytes: 1, capturedAt: "2026-11-10T10:00:00.000Z", claims: [], stable: true, tries: 1, hash: screenId }));
const note = (id: string, screenId: string, extra: Partial<CanvasComment> = {}) =>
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
    ...extra,
  }) as CanvasComment;
const WORKED = { consumedAt: "2026-11-10T09:30:00.000Z" };

describe("the review queue's notes", () => {
  it("puts a note holding the agent's question first among the comments, wherever it is drawn", () => {
    const spot = { tabs: ["grouped" as const], device: "desktop" as const };
    const queue = reviewQueue({
      fresh: [],
      changed: [],
      comments: [note("c1", "home", WORKED), note("c2", "detail", { question: { text: "Which?", at: "x" } })],
      tabs: ["grouped"],
      spotOf: () => spot,
    });
    expect(queue.map((item) => (item.kind === "comment" ? item.comment.id : item.screenId))).toEqual(["c2", "c1"]);
  });
});

describe("the review row with asked and removed notes", () => {
  let host: HTMLDivElement;
  let root: Root;
  let comments: CanvasComment[] = [];
  let deleted: string[] = [];
  const answer = (body: unknown) => new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    deleted = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.includes("/api/design-canvas/comments") && init?.method === "DELETE") {
          const ids = new URL(url, "http://x").searchParams.get("ids")?.split(",") ?? [];
          deleted.push(...ids);
          comments = comments.filter((one) => !ids.includes(one.id));
          return answer({ comments });
        }
        if (url.includes("replies=1")) return answer({ replies: [] });
        if (init?.method === "PATCH") {
          const body = JSON.parse(String(init.body)) as { id: string; approved?: boolean };
          if (typeof body.approved === "boolean")
            comments = comments.map((one) => (one.id === body.id ? { ...one, approvedAt: body.approved ? "2026-11-10T10:00:00.000Z" : null } : one));
          return answer({ comments });
        }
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
    vi.useRealTimers();
  });
  const wait = (ms: number) => act(async () => new Promise((done) => setTimeout(done, ms)));
  const settle = async () => {
    for (let i = 0; i < 6; i += 1) await wait(10);
  };
  const press = async (button: Element | null | undefined) => {
    expect(button).toBeTruthy();
    await act(async () => (button as HTMLButtonElement).click());
    await settle();
  };
  const render = async () => {
    await act(async () => root.render(createElement(CanvasView, { declaration: DECLARATION, canvas: "trips" })));
    /* The row comes with the comments' first read. */
    await until(() => host.querySelector("[data-canvas-review]"));
    await settle();
  };
  const label = () => host.querySelector('[data-canvas-review] button[title="Go to this one"]')?.textContent ?? "";

  it("opens the agent's question first, and leaves a note worked by removing its screen out: closed, not counted, not drawn", async () => {
    comments = [
      note("c1", "home", WORKED),
      note("c2", "list", { question: { text: "Should it follow the title?", at: "2026-11-10T09:10:00.000Z", options: ["Yes", "No"] } }),
      /* As an earlier page left it: worked by removing its screen, still waiting for an approval it no longer needs. */
      note("c3", "gone-option", { ...WORKED, removedAt: WORKED.consumedAt, note: "Remove this option" }),
      note("c4", "detail"),
    ];
    await render();
    expect(label()).toMatch(/^\d+ of 2$/);
    expect(host.querySelector("[data-canvas-review]")?.getAttribute("data-canvas-review")).toBe("comments");
    /* The Send to Agent button counts only c4: c2 waits on the reviewer, c1 is worked, c3 is closed. */
    expect([...host.querySelectorAll("button")].find((one) => /^Send to Claude/.test(one.textContent ?? ""))?.textContent).toBe("Send to Claude1");

    await press(host.querySelector('[data-canvas-review] button[title="Go to this one"]'));
    await settled(host);
    expect(label()).toContain("1 of 2");
    expect(host.querySelector("[data-canvas-pin-open]")?.getAttribute("data-canvas-pin-open")).toBe("c2");
    expect(host.querySelector('[data-canvas-pin-open="c2"] [data-canvas-question]')?.textContent).toContain("Should it follow the title?");

    for (let step = 0; step < 3; step += 1) {
      await press(host.querySelector('[data-canvas-review] button[aria-label="Next"]'));
      await settled(host);
      expect(host.querySelector("[data-canvas-pin-open]")?.getAttribute("data-canvas-pin-open")).not.toBe("c3");
    }
    expect(host.querySelector('[data-canvas-pin="c3"]')).toBeNull();
    expect(host.querySelector("[data-canvas-removed-note]")).toBeNull();
    expect(deleted).toEqual([]);
  });

  it("Approve All leaves the agent's question and a choice still to make", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    comments = [
      note("c1", "home", WORKED),
      note("c2", "list", { question: { text: "Which?", at: "2026-11-10T09:10:00.000Z" } }),
      note("c5", "detail", { ...WORKED, answer: { text: "Two that fit:", at: WORKED.consumedAt, options: ["Save", "Keep"] } }),
    ];
    await render();
    await press([...host.querySelectorAll("[data-canvas-review] button")].find((one) => one.textContent === "Approve All"));
    await act(async () => vi.advanceTimersByTime(10_000));
    await settle();
    expect(deleted).toEqual(["c1"]);
  });
});
