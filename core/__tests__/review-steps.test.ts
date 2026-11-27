// @vitest-environment jsdom
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { CanvasComment, CanvasDeclaration, CanvasScreen } from "../types";

/**
 * The review row walks the comments one by one, and approving keeps the walk where it is:
 *   - Next always goes to the following item of the queue, and the count says so ("2 of 10" after "1 of 10");
 *   - an approved note keeps its place and its count, grey, with Undo Approve; Previous steps back onto it;
 *   - a dismissed note keeps its place too, red; the last approval or dismissal ends the review as Approve All does: the approved
 *     ones leave behind the undo bar, which goes when its window ends, even while the save is slow;
 *   - a read of the comments that left before an approval and answers after it never puts the old records back (the stepping
 *     jump: the approved note came back into the queue under the reviewer, so the count went from "1 of 9" to "3 of 10").
 */
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => undefined }) }));
(globalThis as { React?: typeof React }).React = React;
const { CanvasView } = await import("../canvas-view");
const { BAR_MOTION } = await import("../canvas-motion");

const IDS = ["s1", "s2", "s3", "s4", "s5"];
const screen = (id: string) => ({ id, label: id, route: `/${id}`, kind: "Pages" }) as CanvasScreen;
const DECLARATION = { title: "Trips", note: "n", viewport: { w: 1440, h: 900 }, frameScale: 0.8, flows: [{ id: "f", title: "Flow", screens: IDS.map(screen), edges: [] }] } as unknown as CanvasDeclaration;
const SHOTS = IDS.map((screenId) => ({ screenId, url: `/${screenId}`, file: `${screenId}.png`, w: 1440, h: 900, bytes: 1, capturedAt: "2026-11-10T10:00:00.000Z", claims: [], stable: true, tries: 1, hash: screenId }));
/* Ten worked notes, two per frame, in the frames' order. */
const worked = (n: number) =>
  ({
    id: `c${n}`,
    flowId: "f",
    screenId: IDS[Math.floor((n - 1) / 2)],
    label: "x",
    route: "/",
    state: null,
    region: { xPct: n % 2 ? 10 : 50, yPct: 10, wPct: 20, hPct: 20 },
    image: "",
    note: `note ${n}`,
    createdAt: "2026-11-10T09:00:00.000Z",
    consumedAt: "2026-11-10T09:30:00.000Z",
  }) as CanvasComment;

describe("stepping the review row", () => {
  let host: HTMLDivElement;
  let root: Root;
  let comments: CanvasComment[] = [];
  let calls: Array<{ method: string; url: string; body: unknown }> = [];
  /** A read of the comments held back until the test lets it answer, with the records as they were when it was asked. */
  let hold: { release: () => void } | null = null;
  let holding = false;
  let deleteDelay = 0;
  /* Each test's own server: a slow answer from an earlier test never touches this one's records. */
  let generation = 0;
  const answer = (body: unknown) => new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    comments = Array.from({ length: 10 }, (_, at) => worked(at + 1));
    calls = [];
    hold = null;
    holding = false;
    deleteDelay = 0;
    generation += 1;
    const mine = generation;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? "GET";
        const body = init?.body ? JSON.parse(String(init.body)) : null;
        if (url.includes("/api/design-canvas/comments")) {
          calls.push({ method, url, body });
          if (method === "PATCH" && body && typeof body === "object" && "approved" in body) {
            const { id, approved } = body as { id: string; approved: boolean };
            comments = comments.map((one) => (one.id === id ? { ...one, approvedAt: approved ? "2026-11-10T10:00:00.000Z" : null } : one));
            return answer({ comments });
          }
          if (method === "PATCH" && body && typeof body === "object" && "reply" in body) {
            const { id, reply } = body as { id: string; reply: { option?: number; text?: string } };
            comments = comments.map((one) =>
              one.id === id && one.question
                ? { ...one, question: { ...one.question, reply: { option: reply.option ?? null, text: reply.text ?? null, at: "2026-11-10T10:00:00.000Z" } }, walkKeptAt: "2026-11-10T10:00:00.000Z" }
                : one,
            );
            return answer({ comments, listening: false });
          }
          if (method === "PATCH" && body && typeof body === "object" && "walk" in body) {
            const { ids } = body as { ids: string[] };
            comments = comments.map((one) => (ids.includes(one.id) ? { ...one, walkKeptAt: null } : one));
            return answer({ comments });
          }
          if (method === "DELETE") {
            const ids = new URL(url, "http://x").searchParams.get("ids")?.split(",") ?? [];
            if (deleteDelay) await new Promise((done) => setTimeout(done, deleteDelay));
            if (mine !== generation) return answer({ comments: [] });
            comments = comments.filter((one) => !ids.includes(one.id));
            return answer({ comments });
          }
          if (url.includes("replies=1")) return answer({ replies: [] });
          const snapshot = comments;
          if (holding) {
            holding = false;
            await new Promise<void>((done) => (hold = { release: done }));
          }
          return answer({ comments: snapshot, waiting: {}, viewedAt: "2026-11-10T08:00:00.000Z" });
        }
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
  const wait = (ms: number) => act(async () => new Promise((done) => setTimeout(done, ms)));
  const settle = async () => {
    for (let i = 0; i < 6; i += 1) await wait(10);
  };
  const label = () => host.querySelector('[data-canvas-review] button[title="Go to this one"]')?.textContent ?? "";
  const openPin = () => host.querySelector("[data-canvas-pin-open]")?.getAttribute("data-canvas-pin-open") ?? null;
  /** Waits for a condition (the camera glides before a box opens; a busy machine is slow), up to a few seconds. */
  const until = async <T,>(read: () => T, ms = 4000): Promise<T> => {
    for (let waited = 0; waited < ms; waited += 50) {
      const value = read();
      if (value) return value;
      await wait(50);
    }
    return read();
  };
  const press = async (button: Element | null | undefined, what = "a button") => {
    expect(button, `${what} is there`).toBeTruthy();
    await act(async () => (button as HTMLButtonElement).click());
    await wait(100);
  };
  const rowButton = (name: string) => host.querySelector(`[data-canvas-review] button[aria-label="${name}"]`);
  const boxButton = (name: string) => [...host.querySelectorAll("[data-canvas-pin-open] button")].find((one) => one.textContent === name);
  const pressIn = async (name: string) =>
    press(await until(() => boxButton(name)), `${name} in ${openPin() ?? "no open box"} (${[...host.querySelectorAll("[data-canvas-pin-open] button")].map((one) => one.textContent).join("|")})`);
  /** The box that opens once the camera lands. */
  const opened = (id: string) => until(() => openPin() === id);
  const start = async () => {
    await act(async () => root.render(createElement(CanvasView, { declaration: DECLARATION, canvas: "trips" })));
    await settle();
    await press(await until(() => host.querySelector('[data-canvas-review] button[title="Go to this one"]')));
    await until(() => openPin());
  };

  it("Next always goes to the following item, and the count follows it", { timeout: 30_000 }, async () => {
    await start();
    expect(label()).toBe("1 of 10");
    expect(openPin()).toBe("c1");
    for (let n = 2; n <= 10; n += 1) {
      await press(rowButton("Next"));
      expect(label()).toBe(`${n} of 10`);
      await opened(`c${n}`);
      expect(openPin()).toBe(`c${n}`);
    }
  });

  it("Approve keeps the note in its place, closed and not drawn; the label shows it grey with Undo Approve; Approve & Next goes on to 2 of 10; Previous steps back", { timeout: 30_000 }, async () => {
    await start();
    await pressIn("Approve");
    expect(label()).toBe("1 of 10");
    expect(openPin()).toBeNull();
    /* Its outline and pin fade out with the box, then are gone. */
    expect(await until(() => host.querySelector('[data-canvas-pin="c1"]') === null)).toBeTruthy();
    expect(calls.some((one) => one.method === "DELETE")).toBe(false);
    await press(host.querySelector('[data-canvas-review] button[title="Go to this one"]'));
    await opened("c1");
    expect(host.querySelector('[data-canvas-pin="c1"]')?.getAttribute("data-canvas-pin-tone")).toBe("grey");
    expect(boxButton("Undo Approve")).toBeTruthy();
    expect(boxButton("Approve")).toBeUndefined();
    expect(boxButton("Dismiss")).toBeUndefined();
    /* Undo Approve: green again, in the same place. */
    await pressIn("Undo Approve");
    expect(host.querySelector('[data-canvas-pin="c1"]')?.getAttribute("data-canvas-pin-tone")).toBe("green");
    await pressIn("Approve & Next");
    expect(label()).toBe("2 of 10");
    await opened("c2");
    await press(rowButton("Previous"));
    expect(label()).toBe("1 of 10");
    await opened("c1");
    expect(await until(() => boxButton("Undo Approve"))).toBeTruthy();
  });

  it("a read that left before the approval never puts the approved note back under the reviewer", { timeout: 30_000 }, async () => {
    await start();
    /* A read of the comments leaves now and answers only after the approval. */
    holding = true;
    await act(async () => document.dispatchEvent(new Event("visibilitychange")));
    await settle();
    expect(hold).not.toBeNull();
    await pressIn("Approve & Next");
    expect(label()).toBe("2 of 10");
    await act(async () => hold?.release());
    await settle();
    expect(label()).toBe("2 of 10");
    /* Approved, c1 keeps its place in the row and is drawn only while open: not now. */
    expect(await until(() => host.querySelector('[data-canvas-pin="c1"]') === null)).toBeTruthy();
    await press(rowButton("Next"));
    expect(label()).toBe("3 of 10");
    await opened("c3");
  });

  it("the last approval ends the review: the approved notes leave behind the undo bar, which goes when its window ends while the save is slow", { timeout: 30_000 }, async () => {
    comments = comments.slice(0, 3);
    deleteDelay = 6000;
    await start();
    await pressIn("Approve & Next");
    await pressIn("Approve & Next");
    expect(label()).toBe("3 of 3");
    await pressIn("Approve");
    const bar = host.querySelector("[data-canvas-undo]") as HTMLElement;
    expect(bar).not.toBeNull();
    for (const token of BAR_MOTION.split(" ")) expect(bar.classList.contains(token)).toBe(true);
    expect(bar.textContent).toContain("Approved 3");
    expect(await until(() => host.querySelector("[data-canvas-review]") === null, 2000)).toBe(true);
    /* The window is three seconds; the save takes six, and the bar is gone all the same, well before the save answers. */
    await wait(2600);
    expect(await until(() => host.querySelector("[data-canvas-undo]") === null, 2000)).toBe(true);
    expect(host.querySelectorAll("[data-canvas-pin]").length).toBe(0);
    expect(calls.filter((one) => one.method === "DELETE").map((one) => new URL(one.url, "http://x").searchParams.get("ids"))).toEqual(["c1,c2,c3"]);
  });

  it("Undo within the window restores everything", { timeout: 30_000 }, async () => {
    comments = comments.slice(0, 2);
    await start();
    await pressIn("Approve & Next");
    await pressIn("Approve");
    expect(host.querySelector("[data-canvas-undo]")).not.toBeNull();
    await press([...host.querySelectorAll("[data-canvas-undo] button")].find((one) => one.textContent === "Undo"));
    await wait(3400);
    expect(calls.some((one) => one.method === "DELETE")).toBe(false);
    /* Both are back, approved: counted in the row, drawn only while open. */
    expect(host.querySelectorAll("[data-canvas-pin]").length).toBe(0);
    expect(label()).toMatch(/ of 2$/);
  });

  it("a note sent back during the review (an answered question) keeps its place, red, and the last approval still ends the review", { timeout: 30_000 }, async () => {
    comments = [
      { ...worked(1), consumedAt: null, handedOffAt: "2026-11-10T09:10:00.000Z", question: { text: "Which corner?", at: "2026-11-10T09:20:00.000Z", options: ["Left", "Right"] } },
      worked(2),
    ];
    await start();
    expect(label()).toBe("1 of 2");
    await opened("c1");
    await act(async () => (host.querySelector('[data-canvas-option="2"]') as HTMLButtonElement).click());
    await press(host.querySelector("[data-canvas-reply-send]"));
    expect(label()).toBe("1 of 2");
    expect(host.querySelector('[data-canvas-pin="c1"]')?.getAttribute("data-canvas-pin-tone")).toBe("red");
    await press(rowButton("Next"));
    await opened("c2");
    await pressIn("Approve");
    expect(host.querySelector("[data-canvas-undo]")?.textContent).toContain("Approved 1");
    await until(() => calls.some((one) => one.method === "DELETE"), 5000);
    expect(calls.filter((one) => one.method === "DELETE").map((one) => new URL(one.url, "http://x").searchParams.get("ids"))).toEqual(["c2"]);
    /* The answered note is the agent's again: it stays, red, and leaves the walk with the end of the review. */
    expect(host.querySelector('[data-canvas-pin="c1"]')?.getAttribute("data-canvas-pin-tone")).toBe("red");
    expect(calls.some((one) => one.method === "PATCH" && JSON.stringify(one.body) === JSON.stringify({ ids: ["c1"], walk: false }))).toBe(true);
  });

  it("a reload starts a new visit: notes approved, dismissed or answered before it leave the list, still drawn by their pins where they are drawn", { timeout: 30_000 }, async () => {
    const at = "2026-11-10T10:00:00.000Z";
    comments = comments.map((one) =>
      one.id === "c1"
        ? { ...one, approvedAt: at }
        : one.id === "c2"
          ? { ...one, consumedAt: null, handedOffAt: null, walkKeptAt: at, note: "Still too large", history: [{ note: "note 2", at }] }
          : one.id === "c3"
            ? { ...one, consumedAt: null, handedOffAt: at, walkKeptAt: at, question: { text: "Which corner?", at, options: ["Left", "Right"], reply: { option: 1, text: null, at } } }
            : one,
    );
    /* The page as it opens after a reload: only the notes that need the reviewer now. */
    await start();
    expect(label()).toBe("1 of 7");
    await opened("c4");
    /* Sent back and answered: with the agent again, drawn red by their pins. An approved one is drawn only while open. */
    expect(host.querySelector('[data-canvas-pin="c2"]')?.getAttribute("data-canvas-pin-tone")).toBe("red");
    expect(host.querySelector('[data-canvas-pin="c3"]')?.getAttribute("data-canvas-pin-tone")).toBe("red");
    expect(host.querySelector('[data-canvas-pin="c1"]')).toBeNull();
    await press(rowButton("Next"));
    expect(label()).toBe("2 of 7");
    await opened("c5");
  });
});
