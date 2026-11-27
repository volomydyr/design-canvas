// @vitest-environment jsdom
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { CanvasScreen, CanvasShot } from "../types";

/**
 * The row under a frame never passes the frame's right edge (`fitFoot` in canvas-frame.tsx): at any width, with or without hold
 * to see before, zero to two other devices, a failure pill and parts chips, it gives way in a fixed order (the chips to +N then
 * gone, Open to its icon, the failure pill to an icon, the devices to one button) and, narrower than its smallest form, goes on in
 * lines under the frame. Every combination is reckoned, and rendered at the widths the canvas draws frames at.
 */
(globalThis as { React?: typeof React }).React = React;
const { CanvasFrame, fitFoot } = await import("../canvas-frame");

/* The row's reckoned items, as canvas-frame.tsx reckons them: round buttons 52, Open 116, gaps 12, pills by their words. */
const ROUND = 52;
const OPEN = 116;
const GAP = 12;
const PARTS = ["button.tsx", "dialog.tsx", "badge.tsx", "card.tsx"].map((name) => ({ id: name, name }));
const ROOMS = [...Array.from({ length: 160 }, (_, i) => 160 + i * 8), 2000];

describe("the row's fitting rule, reckoned", () => {
  it("never passes the frame's width in any combination, and only goes on in lines below its smallest form", () => {
    let combos = 0;
    for (const room of ROOMS)
      for (const clock of [true, false])
        for (const hold of [true, false])
          for (const twins of [0, 1, 2])
            for (const failed of [true, false])
              for (const parts of [[], PARTS.slice(0, 1), PARTS]) {
                combos += 1;
                const fit = fitFoot({ room, clock, hold, twins, failed, parts });
                const smallest = (clock ? ROUND + GAP : 0) + (hold ? ROUND + GAP : 0) + ROUND + (twins > 0 ? GAP + ROUND : 0) + (failed ? GAP + ROUND : 0);
                if (fit.wrap) expect(smallest).toBeGreaterThan(room);
                else expect(fit.width).toBeLessThanOrEqual(room);
              }
    expect(combos).toBeGreaterThan(10_000);
  });

  it("gives way in its fixed order: chips first, then Open, then the failure pill, then the devices", () => {
    const at = (room: number) => fitFoot({ room, clock: true, hold: true, twins: 2, failed: true, parts: PARTS });
    const wide = at(2000);
    expect([wide.open, wide.failed, wide.twins, wide.parts.shown.length]).toEqual(["words", "pill", "each", 4]);
    /* Narrowing step by step: once something gave way, everything before it in the order has given way too. */
    let seen = { chips: false, open: false, failed: false, twins: false };
    for (let room = 2000; room >= 160; room -= 4) {
      const fit = at(room);
      const now = { chips: fit.parts.shown.length < 4, open: fit.open === "icon", failed: fit.failed === "icon", twins: fit.twins === "one" };
      if (now.open) expect(fit.parts.shown.length).toBe(0);
      if (now.failed) expect(now.open).toBe(true);
      if (now.twins) expect(now.failed).toBe(true);
      /* Nothing comes back as the row narrows. */
      for (const key of Object.keys(now) as Array<keyof typeof now>) if (seen[key]) expect(now[key]).toBe(true);
      seen = now;
    }
    expect(seen).toEqual({ chips: true, open: true, failed: true, twins: true });
  });

  it("keeps the most chips that fit, then +N, before any chip goes", () => {
    const fit = fitFoot({ room: 64 + 52 + 116 + 12 + 6 * 12 + 2 * (Math.round(10 * 23 * 0.6) + 28), clock: true, hold: true, twins: 0, failed: false, parts: PARTS });
    expect(fit.parts.shown.length).toBeGreaterThan(0);
    expect(fit.parts.plus).toBe(true);
    expect(fit.parts.shown.length + fit.parts.hidden.length).toBe(PARTS.length);
  });
});

describe("the row as drawn", () => {
  let host: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });
  const screen = { id: "home", label: "Home", route: "/home" } as CanvasScreen;
  const shot = (previous: boolean, failed: boolean) =>
    ({
      screenId: "home",
      url: "/home",
      file: "home.webp",
      w: 1440,
      h: 900,
      bytes: 1,
      capturedAt: "x",
      claims: failed ? [{ claim: "Home", met: false }] : [],
      stable: true,
      tries: 1,
      hash: "now",
      ...(previous ? { previous: { hash: "was", w: 1440, h: 900 } } : {}),
    }) as unknown as CanvasShot;
  /* The reckoned width of each item drawn in the row, by what it is. */
  const widthOf = (el: Element): number => {
    if (el.matches("[data-canvas-open]")) return el.textContent?.includes("Open") ? OPEN : ROUND;
    if (el.querySelector("[data-canvas-open]")) return widthOf(el.querySelector("[data-canvas-open]")!);
    if (el.textContent === "Not what it claims") return Math.round(18 * 23 * 0.55) + 28;
    const chip = el.matches("[data-canvas-part-chip]") ? el : null;
    if (chip) return Math.round((chip.textContent ?? "").length * 23 * 0.6) + 28;
    if (/^\+\d+$/.test(el.textContent ?? "")) return Math.round((el.textContent ?? "").length * 23 * 0.6) + 28;
    return ROUND;
  };

  it("draws what the rule chose, and the reckoned row fits the frame, at every width the canvas draws frames at", async () => {
    let drawn = 0;
    for (const room of [160, 200, 240, 312, 400, 520, 667, 900, 1152])
      for (const hold of [true, false])
        for (const twins of [0, 1, 2])
          for (const failed of [true, false])
            for (const chips of [0, 4]) {
              const list = (["tablet", "phone"] as const).slice(0, twins).map((device) => ({ device, go: () => undefined }));
              await act(async () =>
                root.render(
                  createElement(CanvasFrame, {
                    canvas: "tasks",
                    screen,
                    groupId: "main",
                    shot: shot(hold, failed),
                    manifestLoaded: true,
                    scale: room / 1440,
                    chromeW: room,
                    pins: [],
                    nextNumber: 1,
                    showTitle: false,
                    commenting: false,
                    onSave: async () => undefined,
                    onDeletePin: () => undefined,
                    onEditPin: async () => undefined,
                    onFeedback: async () => undefined,
                    openPin: null,
                    onOpenPin: () => undefined,
                    isChanged: true,
                    twins: list,
                    parts: chips ? { items: PARTS.slice(0, chips), open: () => undefined } : null,
                  }),
                ),
              );
              drawn += 1;
              const row = host.querySelector("[data-canvas-foot]")!;
              const items = [...row.children];
              const fit = fitFoot({ room, clock: true, hold, twins, failed, parts: chips ? PARTS.slice(0, chips) : [] });
              const width = items.reduce((sum, one) => sum + widthOf(one), 0) + Math.max(0, items.length - 1) * GAP;
              if (fit.wrap) expect(row.className).toContain("flex-wrap");
              else expect(width).toBeLessThanOrEqual(room);
              expect(Boolean(host.querySelector("[data-canvas-open]")?.textContent?.includes("Open"))).toBe(fit.open === "words");
              expect(host.querySelectorAll("[data-canvas-twin]").length).toBe(fit.twins === "each" ? twins : 0);
              expect(Boolean(host.querySelector("[data-canvas-twins]"))).toBe(fit.twins === "one" && twins > 0);
              expect(Boolean(host.querySelector("[data-canvas-failed]"))).toBe(fit.failed === "icon");
              expect(host.querySelectorAll("[data-canvas-part-chip]").length).toBe(fit.parts.shown.length);
              /* The order never changes: switch, action, Open, devices, failure, chips. */
              const kinds = items.map((one) =>
                one.querySelector("[data-canvas-today-missing]") || one.matches("[data-canvas-today-missing]")
                  ? "clock"
                  : one.querySelector("[data-canvas-hold]")
                    ? "hold"
                    : one.matches("[data-canvas-open]") || one.querySelector("[data-canvas-open]")
                      ? "open"
                      : one.querySelector("[data-canvas-twin], [data-canvas-twins]")
                        ? "device"
                        : one.textContent === "Not what it claims" || one.querySelector("[data-canvas-failed]")
                          ? "failed"
                          : "chip",
              );
              const rank = { clock: 0, hold: 1, open: 2, device: 3, failed: 4, chip: 5 };
              expect([...kinds].sort((a, b) => rank[a] - rank[b])).toEqual(kinds);
            }
    expect(drawn).toBe(9 * 2 * 3 * 2 * 2);
  }, 120_000);
});
