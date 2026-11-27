// @vitest-environment jsdom
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

(globalThis as { React?: typeof React }).React = React;
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const { COPIED_MS, COPY_WORDS, HandoffButton, SENT_MS } = await import("../canvas-handoff");

type Prompt = Parameters<typeof HandoffButton>[0]["prompt"];
type Round = { note: string; at: string };
/** Comments the reviewer wrote and no send carried (`handedOffAt: null`), unless `sent` names the ones a send carried. */
const promptOf = (ids: string[], history: Round[] = [], sent: Record<string, string | undefined> = {}) =>
  ({
    text: `Act on all ${ids.length} design comment(s)`,
    summary: `${ids.length} comment${ids.length === 1 ? "" : "s"} to send`,
    waiting: ids.map((id) => ({ id, createdAt: "2026-11-09T10:00:00Z", history, ...(id in sent ? (sent[id] === undefined ? {} : { handedOffAt: sent[id] }) : { handedOffAt: null }) })),
  }) as unknown as Prompt;

/**
 * Send to Agent is one white button in two parts. The main part does what it says at once; while it says a status (Sending, Sent,
 * Working) it is no button: no tab stop, no press, read out and named on the arrow, which takes the focus a press on the main
 * part had. A send that finds no agent turns the button to Copy Prompt; nothing opens by itself. The arrow opens the menu: a
 * summary line, Copy Prompt (Copied for a moment, never closing the menu, recorded as a copy) and Clear Unsent (only what was never sent, shown only when there is some; asks once, naming what goes). Escape
 * closes it and gives the focus back to the arrow.
 */
describe("Send to Agent's two parts and its menu", () => {
  let host: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    window.localStorage.clear();
    vi.useFakeTimers();
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  const main = () => host.querySelector("[data-canvas-handoff-send]") as HTMLButtonElement;
  const more = () => host.querySelector('[aria-label="More send options"]') as HTMLButtonElement;
  const menu = () => host.querySelector("[data-canvas-send-menu]");
  const words = () => main().textContent?.trim();
  const rows = () => [...host.querySelectorAll("[data-canvas-send-menu] button")].map((one) => one.textContent?.trim());
  const summary = () => host.querySelector("[data-canvas-send-summary]")?.textContent;
  const posts = (fetch: ReturnType<typeof vi.fn>) => fetch.mock.calls.filter(([, init]) => (init as RequestInit | undefined)?.method === "POST");
  /** A fetch that answers the hand-off write when `answer` is called, so the sending state can be seen. */
  const pending = (listening: boolean, ok = true) => {
    let answer = () => {};
    const fetch = vi.fn(
      (_url: string, init?: RequestInit) =>
        new Promise<Response>((done) => {
          if (init?.method !== "POST") return done(new Response("Not found", { status: 404 }));
          answer = () => done(ok ? Response.json({ at: new Date().toISOString(), listening }) : new Response("no", { status: 500 }));
        }),
    );
    vi.stubGlobal("fetch", fetch);
    return { fetch, answer: () => answer() };
  };
  const render = (ids: string[], history: Round[] = [], sent: Record<string, string | undefined> = {}, onClearAll = () => {}) =>
    act(() => root.render(createElement(HandoffButton, { prompt: promptOf(ids, history, sent), canvas: "trips", onClearAll })));

  it("at rest says Send to Agent and the count, its arrow named for the menu; the main part comes first in the tab order", () => {
    pending(true);
    render(["c1", "c2"]);
    expect(words()).toBe("Send to Claude2");
    expect(main().tagName).toBe("BUTTON");
    expect(more().getAttribute("aria-expanded")).toBe("false");
    const order = [...host.querySelectorAll("button")];
    expect(order.indexOf(main())).toBeLessThan(order.indexOf(more()));
    expect(menu()).toBeNull();
  });

  it("one press sends at once: the pressed words hold until the answer, then Sent with a check at the same width, then the pressed button again; the menu stays closed", async () => {
    const { fetch, answer } = pending(true);
    render(["c1"]);
    main().focus();
    await act(async () => main().click());
    expect(words()).toBe("Send to Claude1");
    expect(main().getAttribute("data-canvas-handoff-send")).toBe("sending");
    await act(async () => main().click());
    expect(posts(fetch)).toHaveLength(1);
    await act(async () => answer());
    await act(async () => vi.advanceTimersByTime(50));
    expect(words()).toBe("Sent");
    expect(document.activeElement).toBe(more());
    expect(main().querySelector("svg")).not.toBeNull();
    expect(main().getAttribute("role")).toBe("status");
    expect([...host.querySelectorAll("button")]).toEqual([more()]);
    expect(more().getAttribute("aria-describedby")).toBe(main().id);
    expect(menu()).toBeNull();
    /* After its moment, the button that was pressed comes back. */
    await act(async () => vi.advanceTimersByTime(SENT_MS + 50));
    expect(words()).toBe("Send to Claude1");
    expect(main().tagName).toBe("BUTTON");
    /* Something new waits: back at rest with the new count. */
    render(["c1", "c2"]);
    expect(words()).toBe("Send to Claude2");
    /* A reopened note counts as new. */
    render(["c1"], [{ note: "The first words", at: "2026-11-09T12:00:00Z" }]);
    expect(words()).toBe("Send to Claude1");
  });

  it("a send that finds no agent, or one the server refused, turns the button to Copy Prompt; nothing opens, nothing is sent again", async () => {
    const { fetch, answer } = pending(false);
    render(["c1"]);
    await act(async () => main().click());
    await act(async () => answer());
    await act(async () => vi.advanceTimersByTime(50));
    expect(words()).toBe(`${COPY_WORDS}1`);
    expect(menu()).toBeNull();
    expect(posts(fetch)).toHaveLength(1);
    const refused = pending(true, false);
    render(["c2"]);
    act(() => root.unmount());
    root = createRoot(host);
    render(["c2"]);
    await act(async () => main().click());
    await act(async () => refused.answer());
    await act(async () => vi.advanceTimersByTime(50));
    expect(words()).toBe(`${COPY_WORDS}1`);
    expect(menu()).toBeNull();
  });

  it("the arrow opens the menu: summary, Copy Prompt and Clear Unsent; Escape closes it and gives the focus back to the arrow", async () => {
    pending(true);
    render(["c1"]);
    expect([...host.querySelectorAll("button")].some((one) => /Clear Unsent/.test(one.textContent ?? ""))).toBe(false);
    act(() => more().click());
    await act(async () => vi.advanceTimersByTime(50));
    expect(more().getAttribute("aria-expanded")).toBe("true");
    expect(summary()).toBe("1 comment to send");
    expect(rows()).toEqual(["Copy Prompt", "Clear Unsent"]);
    /* From where the focus is, as a key press comes: the menu takes Escape on its way down from the document. */
    act(() => {
      (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    await act(async () => vi.advanceTimersByTime(400));
    expect(menu()).toBeNull();
    expect(document.activeElement).toBe(more());
  });

  it("Copy Prompt in the menu says Copied for a moment, never closes the menu, and records the hand-off as a copy", async () => {
    const { fetch } = pending(true);
    vi.stubGlobal("navigator", { clipboard: { writeText: vi.fn(async () => {}) } });
    render(["c1"]);
    act(() => more().click());
    await act(async () => (host.querySelector("[data-canvas-send-copy]") as HTMLButtonElement).click());
    expect(rows()).toEqual(["Copied", "Clear Unsent"]);
    await act(async () => vi.advanceTimersByTime(COPIED_MS + 50));
    expect(rows()).toEqual(["Copy Prompt", "Clear Unsent"]);
    expect(menu()?.getAttribute("data-open")).toBe("true");
    expect(posts(fetch).map(([, init]) => JSON.parse(String((init as RequestInit).body)))).toEqual([{ handoff: "copy" }]);
  });

  it("Clear Unsent counts by the server's rule: only what no send carried; an older record with no sent date counts as sent", async () => {
    pending(true);
    const cleared = vi.fn();
    /* c1 never sent, c2 sent, c3 older than the sent date (none recorded): only c1 is unsent. */
    render(["c1", "c2", "c3"], [], { c2: "2026-11-09T11:00:00Z", c3: undefined }, cleared);
    act(() => more().click());
    await act(async () => vi.advanceTimersByTime(50));
    const clear = () => host.querySelector("[data-canvas-send-clear]") as HTMLButtonElement | null;
    expect(clear()?.textContent?.trim()).toBe("Clear Unsent");
    await act(async () => clear()!.click());
    expect(clear()?.textContent?.trim()).toBe("Clear 1 unsent comment?");
    await act(async () => clear()!.click());
    expect(cleared).toHaveBeenCalledTimes(1);
    /* Nothing unsent: the row is not offered, though comments wait. */
    act(() => root.unmount());
    root = createRoot(host);
    render(["c2", "c3"], [], { c2: "2026-11-09T11:00:00Z", c3: undefined });
    act(() => more().click());
    await act(async () => vi.advanceTimersByTime(50));
    expect(clear()).toBeNull();
    expect(rows()).toEqual(["Copy Prompt"]);
  });
});
