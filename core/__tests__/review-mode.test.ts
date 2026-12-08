/**
 * Review mode's rules that need no browser (core/canvas-focus.tsx): the internal switch read from the address, and how the picture
 * card is drawn beside the box: a screen that fits whole, fitted as the original view fits it and never above one and a half times
 * its real size; a long page at reading width in a card as tall as the room, scrolled inside so the comment's outline is in the
 * middle, never past the page's top or bottom; a changed or new screen holding only Mark Seen, in either of its two views; and the
 * review row's label as the mode's control.
 */
// @vitest-environment jsdom
import * as React from "react";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it } from "vitest";

import type { CanvasComment } from "../types";

(globalThis as { React?: typeof React }).React = React;
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const { reviewModeSwitch, reviewFit, reviewBoxW, ReviewMode, SHADOW_ROOM, SHADOW_ROOM_ABOVE, SHADOW_ROOM_BELOW, ROOM_UNDER_PAIR, REVIEW_ROW_REACH, ROOM_ABOVE_PAIR, TOP_BAR_REACH, PUSH_DOWN, columnFade, PAIR_GAP, reviewCardTitle, readyToSend } = await import("../canvas-focus");
const { NOTE_BOX_SHADOW, CommentLayer, NoteBoxContext, NOTE_GHOST, NOTE_PRIMARY, NOTE_SECONDARY, NOTE_LOOK, NOTE_LOOK_OFF, NOTE_LOOK_ROUND, HIDE_HIGHLIGHT, SHOW_HIGHLIGHT } = await import("../canvas-comments");
const { ReviewRow } = await import("../canvas-review");

describe("the switch", () => {
  it("is off unless the address asks for it, and can name the comment to open on", () => {
    expect(reviewModeSwitch("")).toEqual({ on: false, openOn: null });
    expect(reviewModeSwitch("?review-mode")).toEqual({ on: true, openOn: null });
    expect(reviewModeSwitch("?x=1&review-mode=c4")).toEqual({ on: true, openOn: "c4" });
  });
});

/* The mode's own size; the room across leaves the box (468), the 40px gap and the veil's sides (176 with the gap), the room down
   the bars (260). */
const view = { w: 1440, h: 900 };
const across = 1440 - 468 - 176;
const down = 900 - 260;

describe("the pair", () => {
  it("keeps 40px between the picture card and the box", () => {
    expect(PAIR_GAP).toBe(40);
  });
});

describe("a narrow window", () => {
  it("narrows the box so a wide screen gets more width than the box", () => {
    for (const w of [960, 1024, 1180]) {
      const boxW = reviewBoxW(w);
      const fit = reviewFit({ view: { w, h: 900 }, frame: { w: 1280, h: 800 }, real: 1, region: null, boxW });
      expect(boxW).toBeLessThan(468);
      expect(fit.card.w).toBeGreaterThan(boxW);
    }
  });
  it("keeps the full box where there is room, and never narrows it under its own row of buttons", () => {
    expect(reviewBoxW(1440)).toBe(468);
    expect(reviewBoxW(1920)).toBe(468);
    expect(reviewBoxW(600)).toBe(380);
  });
});

describe("the picture card", () => {
  it("a small screen: whole, never above one and a half times its real size", () => {
    const fit = reviewFit({ view, frame: { w: 200, h: 150 }, real: 1.25, region: null });
    expect(fit.long).toBe(false);
    expect(fit.zoom).toBeCloseTo(1.25 * 1.5);
    expect(fit.card).toEqual({ w: Math.round(200 * 1.875), h: Math.round(150 * 1.875) });
    expect(fit.scrollTop).toBe(0);
  });

  it("a desktop screen: whole and fitted beside the box, as the original view fits it", () => {
    const fit = reviewFit({ view, frame: { w: 1152, h: 720 }, real: 1.25, region: { xPct: 10, yPct: 10, wPct: 10, hPct: 10 } });
    expect(fit.long).toBe(false);
    expect(fit.zoom).toBeCloseTo(Math.min(across / 1152, down / 720));
    expect(fit.card.w).toBe(Math.round(1152 * fit.zoom));
    expect(fit.scrollTop).toBe(0);
  });

  it("a long page: at reading width, the card as tall as the room, scrolled so the outline is in its middle", () => {
    const frame = { w: 1152, h: 3360 };
    const region = { xPct: 40, yPct: 50, wPct: 20, hPct: 4 };
    const fit = reviewFit({ view, frame, real: 1.25, region });
    expect(fit.long).toBe(true);
    expect(fit.zoom).toBeCloseTo(across / 1152);
    expect(fit.card).toEqual({ w: across, h: down });
    const middle = frame.h * 0.52 * fit.zoom - fit.scrollTop;
    expect(Math.abs(middle - down / 2)).toBeLessThanOrEqual(1);
  });

  it("a long page's outline near its end: scrolled to the page's foot, not past it", () => {
    const frame = { w: 1152, h: 3360 };
    const fit = reviewFit({ view, frame, real: 1.25, region: { xPct: 40, yPct: 96, wPct: 20, hPct: 3 } });
    expect(fit.scrollTop).toBe(Math.round(frame.h * fit.zoom - fit.card.h));
  });

  it("a long page's outline near its top: scrolled to the page's top, not before it", () => {
    const fit = reviewFit({ view, frame: { w: 1152, h: 3360 }, real: 1.25, region: { xPct: 40, yPct: 2, wPct: 20, hPct: 3 } });
    expect(fit.long).toBe(true);
    expect(fit.scrollTop).toBe(0);
  });

  it("a long page with no area (a changed or new screen): opens at its top", () => {
    expect(reviewFit({ view, frame: { w: 1152, h: 3360 }, real: 1.25, region: null }).scrollTop).toBe(0);
  });

  it("the lowest outline of a long page is fully inside the card", () => {
    const frame = { w: 1152, h: 3360 };
    const region = { xPct: 60, yPct: 94, wPct: 25, hPct: 5 };
    const fit = reviewFit({ view, frame, real: 1.25, region });
    const top = (frame.h * region.yPct * fit.zoom) / 100 - fit.scrollTop;
    const bottom = top + (frame.h * region.hPct * fit.zoom) / 100;
    expect(top).toBeGreaterThanOrEqual(0);
    expect(bottom).toBeLessThanOrEqual(fit.card.h + 1);
  });

  it("a long page's outline taller than the card: its top in view, with room above it", () => {
    const frame = { w: 1152, h: 3360 };
    const fit = reviewFit({ view, frame, real: 1.25, region: { xPct: 0, yPct: 20, wPct: 50, hPct: 40 } });
    expect(fit.scrollTop).toBe(Math.round(frame.h * 0.2 * fit.zoom - 40));
  });

  it("a phone screen fits whole by its height", () => {
    const fit = reviewFit({ view, frame: { w: 312, h: 675 }, real: 1.25, region: null });
    expect(fit.long).toBe(false);
    expect(fit.card.h).toBe(Math.round(675 * (down / 675)));
  });
});

describe("the review row's mode switch", () => {
  const draw = (mode: { open: boolean } | null) => {
    const host = document.createElement("div");
    const root = createRoot(host);
    act(() => {
      root.render(
        createElement(ReviewRow, {
          show: true,
          onKind: "comments",
          waiting: { comments: 3, changed: 0, new: 0 },
          totals: { comments: 3, changed: 0, new: 0 },
          index: 0,
          total: 3,
          onKindPress: () => undefined,
          onPrev: () => undefined,
          onCurrent: () => undefined,
          onNext: () => undefined,
          onMass: () => undefined,
          mode,
        }),
      );
    });
    const counter = host.querySelector("[data-canvas-review-counter]");
    const out = {
      parts: [...host.querySelectorAll("[data-canvas-review-mode-part]")].map((one) => `${one.textContent}${one.getAttribute("aria-pressed") === "true" ? " on" : ""}`),
      title: counter?.getAttribute("title"),
      icon: Boolean(counter?.querySelector("svg")),
      words: counter?.textContent,
    };
    act(() => root.unmount());
    return out;
  };
  it("is Canvas and Review Mode, the part in effect pressed; the counter stays a plain count that goes to the item", () => {
    expect(draw({ open: false })).toEqual({ parts: ["Canvas on", "Review Mode"], title: "Go to this one", icon: false, words: "1 of 3" });
    expect(draw({ open: true })).toEqual({ parts: ["Canvas", "Review Mode on"], title: "Go to this one", icon: false, words: "1 of 3" });
  });
  it("is left out without the switch", () => {
    expect(draw(null)).toEqual({ parts: [], title: "Go to this one", icon: false, words: "1 of 3" });
  });
});

describe("a changed or new screen: a review card with its badge, title, one quiet line and Mark Seen & Next", () => {
  const draw = (seen: boolean, kind: "changed" | "new" = "changed", parts = false) => {
    const calls: Array<boolean | "undo"> = [];
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    act(() => {
      root.render(
        createElement(ReviewMode, {
          open: true,
          item: { key: `${kind}:s1`, kind, comment: null, screenId: "s1", n: 0, name: "Screen one", seen, at: { x: 0, y: 0 }, frame: { w: 400, h: 300 }, real: 1 },
          pins: [],
          frame: () => createElement("div"),
          noteBox: {
            canvas: "c",
            mapped: false,
            sendReply: async () => ({ ok: true, status: 200, listening: false, error: null }),
            loadReplies: async () => null,
            undoApprove: () => undefined,
          },
          commenting: false,
          onSave: async () => undefined,
          onMarkSeen: (next: boolean) => calls.push(next),
          onUnmarkSeen: () => calls.push("undo"),
          onClose: () => undefined,
          onStep: () => undefined,
          parts,
        }),
      );
    });
    const box = host.querySelector<HTMLElement>("[data-canvas-review-screen]");
    const badge = box?.querySelector<HTMLElement>("[data-canvas-review-badge]");
    const title = box?.querySelector<HTMLElement>("[data-canvas-review-card-title]");
    const card = {
      badge: badge ? { kind: badge.getAttribute("data-canvas-review-badge"), size: badge.className.includes("h-9 w-9"), round: badge.className.includes("rounded-full"), fixed: badge.hasAttribute("data-canvas-theme-fixed"), icon: badge.querySelector("svg")?.getAttribute("width") } : null,
      title: title ? { words: title.textContent, look: title.className.includes("text-[0.875rem]") && title.className.includes("font-semibold") } : null,
    };
    const out = {
      width: box?.style.width ?? null,
      words: box?.textContent ?? null,
      close: box?.querySelectorAll("[aria-label='Close']").length ?? 0,
      actions: [...(box?.querySelectorAll("button:not([aria-label])") ?? [])].map((one) => [one.textContent, one.className.includes("h-9")]),
      why: box?.querySelector("[data-canvas-review-why]")?.className.includes("text-[0.75rem]") ?? false,
      under: host.querySelectorAll("[data-canvas-review-picture] button, [data-canvas-review-foot]").length,
      strip: Boolean(host.querySelector("[data-canvas-review-strip] [data-canvas-review-look]")),
      card,
      closeIcon: box?.querySelector("[aria-label='Close'] svg")?.getAttribute("width") ?? null,
      looks: [...host.querySelectorAll<HTMLButtonElement>("[data-canvas-review-strip] [data-canvas-look-off]")].map((one) => ({
        which: one.getAttribute("data-canvas-look-off"),
        words: one.textContent,
        off: one.getAttribute("aria-disabled"),
        disabled: one.disabled,
        icon: one.querySelector("svg")?.getAttribute("width"),
        why: document.getElementById(one.getAttribute("aria-describedby") ?? "")?.textContent ?? null,
      })),
    };
    act(() => (box?.querySelector("button:not([aria-label])") as HTMLButtonElement | null)?.click());
    act(() => root.unmount());
    host.remove();
    return { ...out, calls };
  };
  it("the card at the comment box's width: its X, the badge, the title, one quiet line, Mark Seen & Next at the pill's size; nothing around the picture", () => {
    const shown = draw(false);
    expect(shown).toMatchObject({
      width: "468px",
      words: "Changed ScreenSince your last reviewMark Seen & Next",
      close: 1,
      closeIcon: "16",
      actions: [["Mark Seen & Next", true]],
      why: true,
      under: 0,
      strip: true,
      calls: [true],
    });
    expect(shown.card).toEqual({ badge: { kind: "changed", size: true, round: true, fixed: true, icon: "16" }, title: { words: "Changed Screen", look: true } });
  });
  it("a new screen says so, in its own badge", () => {
    const shown = draw(false, "new");
    expect(shown.words).toBe("New ScreenSince your last reviewMark Seen & Next");
    expect(shown.card.badge?.kind).toBe("new");
  });
  it("on the Design System canvas the title names a part", () => {
    expect(draw(false, "changed", true).card.title?.words).toBe("Changed Part");
    expect(reviewCardTitle("new", true)).toBe("New Part");
    expect(reviewCardTitle("new", false)).toBe("New Screen");
  });
  it("seen: Undo Mark Seen in the same place", () => {
    expect(draw(true)).toMatchObject({ words: "Changed ScreenSince your last reviewUndo Mark Seen", actions: [["Undo Mark Seen", true]], calls: ["undo"] });
  });
  it("both look buttons are under the card, in order; where nothing draws a working one, each is off with its line", () => {
    expect(draw(false).looks).toEqual([
      { which: "highlight", words: "Hide Highlight", off: "true", disabled: false, icon: "16", why: "Nothing to hide here" },
      { which: "hold", words: "Hold to See Before", off: "true", disabled: false, icon: "16", why: "Nothing to compare yet" },
    ]);
  });
});

describe("the item's box and a new comment", () => {
  it("stays pressable through the item's own fields, and is stepped back (dimmed, out of reach) only while another box is open on the picture", async () => {
    window.history.replaceState(null, "", "/?review-mode");
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    /* `drafting` is on for the item's own Dismiss, answer and Edit fields as well as for a new comment. */
    const props = (drafting: boolean) => ({
      open: true,
      item: { key: "changed:s1", kind: "changed" as const, comment: null, screenId: "s1", n: 0, name: "Screen one", seen: false, at: { x: 0, y: 0 }, frame: { w: 400, h: 300 }, real: 1 },
      pins: [],
      frame: () => createElement("div"),
      noteBox: {
        canvas: "c",
        mapped: false,
        sendReply: async () => ({ ok: true, status: 200, listening: false, error: null }),
        loadReplies: async () => null,
        undoApprove: () => undefined,
        drafting,
      },
      commenting: false,
      onSave: async () => undefined,
      onMarkSeen: () => undefined,
      onUnmarkSeen: () => undefined,
      onClose: () => undefined,
      onStep: () => undefined,
    });
    act(() => root.render(createElement(ReviewMode, props(true))));
    const body = host.querySelector<HTMLElement>("[data-canvas-review-side]")!;
    const layer = host.querySelector<HTMLElement>("[data-canvas-review-draft]")!;
    expect(body.inert).toBe(false);
    const box = document.createElement("div");
    await act(async () => {
      box.setAttribute("data-canvas-draft-box", "");
      layer.appendChild(box);
      await Promise.resolve();
    });
    expect(body.inert).toBe(true);
    expect(body.style.opacity).toBe("0.55");
    await act(async () => {
      box.removeAttribute("data-canvas-draft-box");
      await Promise.resolve();
    });
    expect(body.inert).toBe(false);
    expect(body.style.opacity).toBe("1");
    /* A comment written during the visit, opened again on the picture, steps it back the same way. */
    await act(async () => {
      box.setAttribute("data-canvas-pin-open", "c9");
      await Promise.resolve();
    });
    expect([body.inert, body.style.opacity]).toEqual([true, "0.55"]);
    await act(async () => {
      box.removeAttribute("data-canvas-pin-open");
      await Promise.resolve();
    });
    expect([body.inert, body.style.opacity]).toEqual([false, "1"]);
    act(() => root.render(createElement(ReviewMode, props(false))));
    expect(body.inert).toBe(false);
    act(() => root.unmount());
    host.remove();
  });
});

describe("the box's shadow in the mode", () => {
  /** How far each shadow in a list reaches past its box: its offset plus its blur and spread, the largest of them. */
  const reach = (list: string) =>
    Math.max(
      ...list.split(/,(?![^(]*\))/).map((one) => {
        const [x = 0, y = 0, blur = 0, spread = 0] = (one.replace(/(hsl|rgb)a?\([^)]*\)/g, "").match(/-?[\d.]+(?=px)|\b0\b/g) ?? []).map(Number);
        return Math.max(Math.abs(x), Math.abs(y)) + blur + spread;
      }),
    );
  it("the column's room around the box covers the shadow's reach, in dark and in light", () => {
    const dark = NOTE_BOX_SHADOW.match(/var\(--canvas-box-shadow,\s*(.*)\)$/)?.[1] ?? "";
    expect(reach(dark)).toBe(62);
    /* The light theme's `--canvas-box-shadow` (canvas-light.ts). */
    expect(reach("0 2px 4px rgb(0 0 0 / 0.06), 0 12px 32px rgb(0 0 0 / 0.14)")).toBe(44);
    expect(SHADOW_ROOM).toBeGreaterThanOrEqual(62);
    /* Below, the strip under the box (a 12px gap and its 36px row) and the room under it carry the shadow's whole reach. */
    expect(12 + 36 + SHADOW_ROOM_BELOW).toBeGreaterThanOrEqual(reach(dark));
    /* And that room stops short of the review row, so a full column never scrolls its strip under the row. */
    expect(SHADOW_ROOM_BELOW).toBeLessThan(ROOM_UNDER_PAIR - REVIEW_ROW_REACH);
    /* Above, the room covers how far the shadow reaches up (its blur less its drop), in dark and in light. */
    const up = (list: string) =>
      Math.max(
        ...list.split(/,(?![^(]*\))/).map((one) => {
          const [, y = 0, blur = 0, spread = 0] = (one.replace(/(hsl|rgb)a?\([^)]*\)/g, "").match(/-?[\d.]+(?=px)|\b0\b/g) ?? []).map(Number);
          return blur + spread - y;
        }),
      );
    expect(up(dark)).toBe(26);
    expect(SHADOW_ROOM_ABOVE).toBeGreaterThanOrEqual(up(dark));
    expect(SHADOW_ROOM_ABOVE).toBeGreaterThanOrEqual(up("0 1px 3px rgb(0 0 0 / 0.06), 0 8px 20px rgb(0 0 0 / 0.08)"));
    /* A full column's edge sits 12px under the top bar. */
    expect(ROOM_ABOVE_PAIR + PUSH_DOWN - SHADOW_ROOM_ABOVE).toBe(TOP_BAR_REACH + 12);
  });
  it("the column keeps that room on the sides, a smaller room above and below, with an equal negative margin, and lets presses through its room", () => {
    window.history.replaceState(null, "", "/?review-mode");
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    act(() =>
      root.render(
        createElement(ReviewMode, {
          open: true,
          item: { key: "changed:s1", kind: "changed", comment: null, screenId: "s1", n: 0, name: "Screen one", seen: false, at: { x: 0, y: 0 }, frame: { w: 400, h: 300 }, real: 1 },
          pins: [],
          frame: () => createElement("div"),
          noteBox: { canvas: "c", mapped: false, sendReply: async () => ({ ok: true, status: 200, listening: false, error: null }), loadReplies: async () => null, undoApprove: () => undefined },
          commenting: false,
          onSave: async () => undefined,
          onMarkSeen: () => undefined,
          onUnmarkSeen: () => undefined,
          onClose: () => undefined,
          onStep: () => undefined,
        }),
      ),
    );
    const side = host.querySelector<HTMLElement>("[data-canvas-review-side]")!;
    const room = `${SHADOW_ROOM}px`;
    const above = `${SHADOW_ROOM_ABOVE}px`;
    const below = `${SHADOW_ROOM_BELOW}px`;
    expect([side.style.paddingTop, side.style.paddingRight, side.style.paddingBottom, side.style.paddingLeft]).toEqual([above, room, below, room]);
    expect([side.style.marginTop, side.style.marginRight, side.style.marginBottom, side.style.marginLeft]).toEqual([`-${above}`, `-${room}`, `-${below}`, `-${room}`]);
    expect([above, below]).toEqual(["32px", "16px"]);
    expect(side.className).toContain("pointer-events-none");
    expect(host.querySelector<HTMLElement>("[data-canvas-review-screen]")?.style.width).toBe("468px");
    act(() => root.unmount());
    host.remove();
  });
});

describe("the column's fading edges", () => {
  it("fades only an edge with more past it, over 16px, and nothing when both are reached", () => {
    expect(columnFade({ above: false, below: false })).toBeNull();
    expect(columnFade({ above: false, below: true })).toBe("linear-gradient(to bottom, #000, #000 calc(100% - 16px), transparent)");
    expect(columnFade({ above: true, below: false })).toBe("linear-gradient(to bottom, transparent, #000 16px, #000)");
    expect(columnFade({ above: true, below: true })).toBe("linear-gradient(to bottom, transparent, #000 16px, #000 calc(100% - 16px), transparent)");
  });
});

describe("the reviewed comment's actions in the mode", () => {
  const SENT = "2026-11-02T10:00:00.000Z";
  const worked = {
    id: "c1",
    flowId: "f",
    screenId: "home",
    label: "Home",
    route: "/",
    state: null,
    region: { xPct: 10, yPct: 10, wPct: 20, hPct: 20 },
    image: "",
    note: "Make the title shorter",
    createdAt: "2026-11-01T10:00:00.000Z",
    handedOffAt: SENT,
    consumedAt: SENT,
    answer: { text: "Shortened it", at: SENT },
  } as unknown as CanvasComment;
  /** The open box's buttons, on the canvas or in the mode's column. */
  const buttons = (inMode: boolean) => {
    const host = document.createElement("div");
    const column = document.createElement("div");
    document.body.append(host, column);
    const root = createRoot(host);
    const approved: Array<[string, boolean | undefined]> = [];
    act(() =>
      root.render(
        createElement(
          NoteBoxContext.Provider,
          {
            value: {
              canvas: "c",
              mapped: false,
              sendReply: async () => ({ ok: true, status: 200, listening: false, error: null }),
              loadReplies: async () => [],
              undoApprove: () => undefined,
              ...(inMode ? { panel: { body: column, draft: null, onClose: () => undefined } } : {}),
            },
          },
          createElement(CommentLayer, {
            w: 1000,
            h: 800,
            picture: null,
            target: { screenId: "home", groupId: "f" },
            pins: [{ comment: worked, n: 1 }],
            nextNumber: 2,
            commenting: false,
            onSave: async () => {},
            onDeletePin: (id: string, stay?: boolean) => approved.push([id, stay]),
            onEditPin: async () => {},
            onFeedback: async () => {},
            openPin: "c1",
            onOpenPin: () => {},
          }),
        ),
      ),
    );
    const box = (inMode ? column : host).querySelector("[data-canvas-pin-open]")!;
    const words = [...box.querySelectorAll("button")].map((one) => one.textContent?.trim()).filter((one) => one);
    act(() => [...box.querySelectorAll("button")].find((one) => one.textContent?.trim() === "Approve & Next")?.click());
    act(() => root.unmount());
    host.remove();
    column.remove();
    return { words, approved };
  };
  it("in the mode: Dismiss and Approve & Next, no plain Approve; Approve & Next approves and goes on", () => {
    const shown = buttons(true);
    expect(shown.words).toEqual(["Dismiss", "Approve & Next"]);
    expect(shown.approved).toEqual([["c1", undefined]]);
  });
  it("in the mode the eye leaves the box's row for the strip, as a labeled button that toggles the highlight", () => {
    const host = document.createElement("div");
    const column = document.createElement("div");
    const look = document.createElement("div");
    document.body.append(host, column, look);
    const root = createRoot(host);
    act(() =>
      root.render(
        createElement(
          NoteBoxContext.Provider,
          {
            value: {
              canvas: "c",
              mapped: false,
              sendReply: async () => ({ ok: true, status: 200, listening: false, error: null }),
              loadReplies: async () => [],
              undoApprove: () => undefined,
              panel: { body: column, draft: null, look, onClose: () => undefined },
            },
          },
          createElement(CommentLayer, {
            w: 1000,
            h: 800,
            picture: null,
            target: { screenId: "home", groupId: "f" },
            pins: [{ comment: worked, n: 1 }],
            nextNumber: 2,
            commenting: false,
            onSave: async () => {},
            onDeletePin: () => undefined,
            onEditPin: async () => {},
            onFeedback: async () => {},
            openPin: "c1",
            onOpenPin: () => {},
          }),
        ),
      ),
    );
    expect(column.querySelector("[data-canvas-highlight-toggle]")).toBeNull();
    const toggle = () => look.querySelector<HTMLButtonElement>("[data-canvas-highlight-toggle]");
    expect(toggle()?.textContent).toBe("Hide Highlight");
    expect(toggle()?.className).toBe(NOTE_LOOK);
    expect(toggle()?.querySelector("svg")?.getAttribute("width")).toBe("16");
    expect(host.querySelectorAll("[data-canvas-outline-current]").length).toBe(1);
    act(() => toggle()?.click());
    expect(toggle()?.textContent).toBe("Show Highlight");
    expect(host.querySelectorAll("[data-canvas-outline-current]").length).toBe(0);
    act(() => root.unmount());
    host.remove();
    column.remove();
    look.remove();
  });
  it("a comment written during the visit opens again on the picture, as on the canvas: its words, Edit, Delete and its X", () => {
    const mine = { ...worked, id: "c2", note: "Written in the mode", consumedAt: undefined, answer: undefined, region: { xPct: 50, yPct: 50, wPct: 10, hPct: 10 } } as unknown as CanvasComment;
    const host = document.createElement("div");
    const column = document.createElement("div");
    const layer = document.createElement("div");
    document.body.append(host, column, layer);
    const root = createRoot(host);
    const opened: Array<string | null> = [];
    act(() =>
      root.render(
        createElement(
          NoteBoxContext.Provider,
          {
            value: {
              canvas: "c",
              mapped: false,
              sendReply: async () => ({ ok: true, status: 200, listening: false, error: null }),
              loadReplies: async () => [],
              undoApprove: () => undefined,
              panel: { body: column, draft: layer, look: null, also: "c2", onClose: () => opened.push("mode closed") },
            },
          },
          createElement(CommentLayer, {
            w: 1000,
            h: 800,
            picture: null,
            target: { screenId: "home", groupId: "f" },
            pins: [{ comment: worked, n: 1 }, { comment: mine, n: 2 }],
            nextNumber: 3,
            commenting: false,
            onSave: async () => {},
            onDeletePin: () => undefined,
            onEditPin: async () => {},
            onFeedback: async () => {},
            openPin: "c1",
            onOpenPin: (id: string | null) => opened.push(id),
          }),
        ),
      ),
    );
    expect(column.querySelector("[data-canvas-pin-open]")?.getAttribute("data-canvas-pin-open")).toBe("c1");
    const box = layer.querySelector<HTMLElement>("[data-canvas-pin-open='c2']");
    expect(box?.textContent).toContain("Written in the mode");
    expect([...(box?.querySelectorAll("button") ?? [])].map((one) => one.textContent?.trim() || one.getAttribute("aria-label"))).toEqual(["Close", "Hide highlight", "Delete", "Edit"]);
    act(() => box?.querySelector<HTMLButtonElement>("[aria-label='Close']")?.click());
    expect(opened).toEqual([null]);
    act(() => root.unmount());
    host.remove();
    column.remove();
    layer.remove();
  });
  it("on the canvas the box keeps Approve", () => {
    expect(buttons(false).words).toEqual(["Dismiss", "Approve", "Approve & Next"]);
  });
});

describe("the box's and the mode's buttons", () => {
  it("13px labels at weight 500 on every button constant, the look buttons' ring lifted, the off one quiet with no hover", () => {
    for (const one of [NOTE_GHOST, NOTE_PRIMARY, NOTE_SECONDARY, NOTE_LOOK, NOTE_LOOK_OFF]) {
      expect(one).toContain("text-[0.8125rem]");
      expect(one).toContain("font-medium");
      expect(one).not.toContain("text-[0.75rem]");
    }
    expect(NOTE_LOOK).toContain("ring-[rgb(104_110_110)]");
    expect(NOTE_LOOK).not.toContain("ring-[rgb(63_69_70)]");
    expect(NOTE_LOOK_OFF).not.toContain("hover:");
    expect(NOTE_LOOK_OFF).not.toMatch(/opacity/);
  });
  it("the off look: the working ring, no fill, the label grey, readable on the veil in dark and in light", async () => {
    expect(NOTE_LOOK_OFF).toContain("ring-1 ring-[rgb(104_110_110)]");
    expect(NOTE_LOOK_OFF).toContain("text-[rgb(138_140_140)]");
    expect(NOTE_LOOK_OFF).toContain("cursor-default");
    expect(NOTE_LOOK_OFF).not.toMatch(/(^|\s)bg-/);
    const { lightColor } = await import("../canvas-light");
    const lum = (c: number[]) => {
      const ch = (v: number) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
      return 0.2126 * ch(c[0]) + 0.7152 * ch(c[1]) + 0.0722 * ch(c[2]);
    };
    const contrast = (a: number[], b: number[]) => {
      const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
      return (x + 0.05) / (y + 0.05);
    };
    /* The veil: the stage at 80 percent over a blurred canvas of about the same tone, so the stage itself stands for it. */
    expect(contrast([138, 140, 140], [29, 36, 37])).toBeGreaterThanOrEqual(4.5);
    const light = lightColor([138, 140, 140], "text", "chrome");
    expect(contrast(light, [237, 237, 237])).toBeGreaterThanOrEqual(4.5);
  });
  it("each look place is one grid cell holding the working control's slot and its off twin, so it never changes the row", () => {
    window.history.replaceState(null, "", "/?review-mode");
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    act(() =>
      root.render(
        createElement(ReviewMode, {
          open: true,
          item: { key: "new:s1", kind: "new", comment: null, screenId: "s1", n: 0, name: "Screen one", seen: false, at: { x: 0, y: 0 }, frame: { w: 400, h: 300 }, real: 1 },
          pins: [],
          frame: () => createElement("div"),
          noteBox: { canvas: "c", mapped: false, sendReply: async () => ({ ok: true, status: 200, listening: false, error: null }), loadReplies: async () => null, undoApprove: () => undefined },
          commenting: false,
          onSave: async () => undefined,
          onMarkSeen: () => undefined,
          onUnmarkSeen: () => undefined,
          onClose: () => undefined,
          onStep: () => undefined,
        }),
      ),
    );
    const row = host.querySelector<HTMLElement>("[data-canvas-review-strip]")!;
    expect([...row.children].map((one) => one.getAttribute("data-canvas-review-look-place"))).toEqual(["canvas", "highlight", "hold"]);
    expect(row.className).toContain("gap-2");
    /* Show on Canvas first: icon only, the looks' outline as a circle at their height, named and hinted the same. */
    const show = row.querySelector<HTMLButtonElement>("[data-canvas-show-on-canvas]")!;
    expect(show.closest("[data-canvas-review-look-place]")?.getAttribute("data-canvas-review-look-place")).toBe("canvas");
    expect([show.getAttribute("aria-label"), show.textContent, show.className, show.querySelector("svg")?.getAttribute("width")]).toEqual(["Show on Canvas", "", NOTE_LOOK_ROUND, "16"]);
    expect(NOTE_LOOK_ROUND).toContain("h-9");
    expect(NOTE_LOOK_ROUND).toContain("w-9");
    expect(NOTE_LOOK_ROUND).toContain("ring-[rgb(104_110_110)]");
    for (const place of [...row.children].slice(1)) {
      expect(place.className).toMatch(/(^|\s)grid(\s|$)/);
      expect(place.className).toContain("shrink-0");
      expect([...place.children].map((one) => one.className.includes("col-start-1 row-start-1"))).toEqual([true, true]);
    }
    act(() => root.unmount());
    host.remove();
  });
});

describe("the closing step", () => {
  const draw = (count: number) => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    const closed: string[] = [];
    act(() =>
      root.render(
        createElement(ReviewMode, {
          open: true,
          done: true,
          finish: { count, send: createElement("button", { type: "button", "data-canvas-test-send": "" }, "Send") },
          item: { key: "changed:s1", kind: "changed", comment: null, screenId: "s1", n: 0, name: "Screen one", seen: true, at: { x: 0, y: 0 }, frame: { w: 400, h: 300 }, real: 1 },
          pins: [],
          frame: () => createElement("div", { "data-canvas-test-picture": "" }),
          noteBox: { canvas: "c", mapped: false, sendReply: async () => ({ ok: true, status: 200, listening: false, error: null }), loadReplies: async () => null, undoApprove: () => undefined },
          commenting: false,
          onSave: async () => undefined,
          onMarkSeen: () => undefined,
          onUnmarkSeen: () => undefined,
          onClose: () => closed.push("closed"),
          onStep: () => undefined,
        }),
      ),
    );
    const box = host.querySelector<HTMLElement>("[data-canvas-review-finish]");
    const out = {
      variant: box?.getAttribute("data-canvas-review-finish"),
      kind: host.querySelector("[data-canvas-review-mode-view]")?.getAttribute("data-canvas-review-mode-kind"),
      words: box?.textContent,
      badge: box?.querySelector("[data-canvas-review-badge]")?.getAttribute("data-canvas-review-badge"),
      picture: host.querySelectorAll("[data-canvas-review-picture], [data-canvas-test-picture], [data-canvas-review-strip]").length,
      close: box?.querySelector<HTMLButtonElement>("[data-canvas-review-close]")?.className,
      send: Boolean(box?.querySelector("[data-canvas-review-close] + [data-canvas-test-send]")),
    };
    act(() => box?.querySelector<HTMLButtonElement>("[data-canvas-review-close]")?.click());
    act(() => root.unmount());
    host.remove();
    return { ...out, closed };
  };
  it("with comments to send: no picture, the green badge, the count, Close Review quiet, then the top bar's Send", () => {
    expect(draw(3)).toEqual({
      variant: "send",
      kind: "done",
      words: "Everything Is Reviewed3 comments are ready for ClaudeClose ReviewSend",
      badge: "done",
      picture: 0,
      close: NOTE_GHOST,
      send: true,
      closed: ["closed"],
    });
    expect(readyToSend(1)).toBe("1 comment is ready for Claude");
  });
  it("with nothing to send: the line says so and Close Review is the primary, alone", () => {
    expect(draw(0)).toMatchObject({ variant: "none", words: "Everything Is ReviewedNothing new to send to ClaudeClose Review", close: NOTE_PRIMARY, send: false, closed: ["closed"] });
  });
});

describe("Show on Canvas", () => {
  const draw = (item: Record<string, unknown> | null, done = false) => {
    window.history.replaceState(null, "", "/?review-mode");
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    const shown: string[] = [];
    act(() =>
      root.render(
        createElement(ReviewMode, {
          open: true,
          done,
          item: item as never,
          pins: [],
          frame: () => createElement("div"),
          noteBox: { canvas: "c", mapped: false, sendReply: async () => ({ ok: true, status: 200, listening: false, error: null }), loadReplies: async () => null, undoApprove: () => undefined },
          commenting: false,
          onSave: async () => undefined,
          onMarkSeen: () => undefined,
          onUnmarkSeen: () => undefined,
          onClose: () => shown.push("closed"),
          onShowOnCanvas: () => shown.push("show"),
          onStep: () => undefined,
        }),
      ),
    );
    const strip = host.querySelector("[data-canvas-review-strip]");
    const button = strip?.firstElementChild?.querySelector<HTMLButtonElement>("[data-canvas-show-on-canvas]") ?? null;
    act(() => button?.click());
    const out = { present: Boolean(button), shown };
    act(() => root.unmount());
    host.remove();
    return out;
  };
  const item = (kind: "changed" | "new") => ({ key: `${kind}:s1`, kind, comment: null, screenId: "s1", n: 0, name: "Screen one", seen: false, at: { x: 0, y: 0 }, frame: { w: 400, h: 300 }, real: 1 });
  it("first in the row on a changed and a new screen; a press asks for it and does not close the plain way", () => {
    expect(draw(item("changed"))).toEqual({ present: true, shown: ["show"] });
    expect(draw(item("new"))).toEqual({ present: true, shown: ["show"] });
  });
  it("not on the closing step", () => {
    expect(draw(item("changed"), true)).toEqual({ present: false, shown: [] });
  });
  it("the highlight button's words", () => {
    expect([HIDE_HIGHLIGHT, SHOW_HIGHLIGHT]).toEqual(["Hide Highlight", "Show Highlight"]);
  });
});


describe("each look place shows exactly one button, decided in script", () => {
  it("per kind of item and across changes of item, a rerender in between: never empty, never doubled", async () => {
    const { createPortal } = await import("react-dom");
    const { useContext } = await import("react");
    const { HoldPlace } = await import("../canvas-hold");
    const { ClaimLook, NoteBoxContext: Box } = await import("../canvas-comments");
    /* Stand-ins for the canvas's working controls: drawn into their places with their claim, as the frame and the box draw them. */
    function Working({ highlight, hold }: { highlight: boolean; hold: boolean }) {
      const place = useContext(HoldPlace);
      const look = useContext(Box)?.panel?.look ?? null;
      return createElement(
        "div",
        null,
        highlight && look ? createPortal(createElement(React.Fragment, null, createElement(ClaimLook, { which: "highlight" }), createElement("button", { type: "button", "data-test-working": "highlight" }, "Hide Highlight")), look) : null,
        hold && place ? createPortal(createElement(React.Fragment, null, createElement(ClaimLook, { which: "hold" }), createElement("button", { type: "button", "data-test-working": "hold" }, "Hold to See Before")), place) : null,
      );
    }
    window.history.replaceState(null, "", "/?review-mode");
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    const items = {
      comment: { key: "comment:c1", kind: "comment", comment: { id: "c1", region: { xPct: 1, yPct: 1, wPct: 1, hPct: 1 } }, screenId: "s1", n: 1, name: "One", seen: false, at: { x: 0, y: 0 }, frame: { w: 400, h: 300 }, real: 1 },
      changed: { key: "changed:s2", kind: "changed", comment: null, screenId: "s2", n: 0, name: "Two", seen: false, at: { x: 0, y: 0 }, frame: { w: 400, h: 300 }, real: 1 },
      fresh: { key: "new:s3", kind: "new", comment: null, screenId: "s3", n: 0, name: "Three", seen: false, at: { x: 0, y: 0 }, frame: { w: 400, h: 300 }, real: 1 },
    };
    const draw = (item: (typeof items)[keyof typeof items], highlight: boolean, hold: boolean) =>
      act(() =>
        root.render(
          createElement(ReviewMode, {
            open: true,
            item: item as never,
            pins: [],
            frame: (shown: { key: string }) => createElement(Working, { key: shown.key, highlight, hold }),
            noteBox: { canvas: "c", mapped: false, sendReply: async () => ({ ok: true, status: 200, listening: false, error: null }), loadReplies: async () => null, undoApprove: () => undefined },
            commenting: false,
            onSave: async () => undefined,
            onMarkSeen: () => undefined,
            onUnmarkSeen: () => undefined,
            onClose: () => undefined,
            onStep: () => undefined,
          }),
        ),
      );
    const places = () =>
      Object.fromEntries(
        [...host.querySelectorAll("[data-canvas-review-look-place]")].map((place) => [
          place.getAttribute("data-canvas-review-look-place"),
          [...place.querySelectorAll("button")].map((one) => (one.hasAttribute("data-canvas-look-off") ? "off" : one.hasAttribute("data-canvas-show-on-canvas") ? "show" : "on")),
        ]),
      );
    const steps: Array<[keyof typeof items, boolean, boolean, Record<string, string[]>]> = [
      ["comment", true, true, { canvas: ["show"], highlight: ["on"], hold: ["on"] }],
      ["comment", true, false, { canvas: ["show"], highlight: ["on"], hold: ["off"] }],
      ["changed", false, true, { canvas: ["show"], highlight: ["off"], hold: ["on"] }],
      ["fresh", false, false, { canvas: ["show"], highlight: ["off"], hold: ["off"] }],
      ["changed", false, true, { canvas: ["show"], highlight: ["off"], hold: ["on"] }],
      ["comment", true, true, { canvas: ["show"], highlight: ["on"], hold: ["on"] }],
    ];
    for (const [kind, highlight, hold, want] of steps) {
      draw(items[kind], highlight, hold);
      expect(places(), `${kind} drawn`).toEqual(want);
      draw(items[kind], highlight, hold);
      expect(places(), `${kind} drawn again`).toEqual(want);
    }
    /* Nothing in the row is hidden by a class: no visibility, display or :has rule decides a place. */
    expect(host.querySelector("[data-canvas-review-strip]")?.innerHTML).not.toMatch(/invisible|:has|empty:/);
    act(() => root.unmount());
    host.remove();
  });
});

describe("a tab or size pressed in the mode", () => {
  it("shows that tab's or size's first waiting item, else its first, whatever item is under review", async () => {
    const { reviewPressPick } = await import("../canvas-view");
    const both = { spot: { tabs: ["kinds", "flows"], device: "desktop" }, waits: true };
    const kindsOnly = { spot: { tabs: ["kinds"], device: "desktop" }, waits: true };
    const flowsDone = { spot: { tabs: ["flows"], device: "desktop" }, waits: false };
    const flowsWaiting = { spot: { tabs: ["flows"], device: "desktop" }, waits: true };
    const phone = { spot: { tabs: ["kinds"], device: "phone" }, waits: false };
    const shown = { tab: "kinds", device: "desktop" } as never;
    /* The first waiting item on the pressed tab, even when the item under review is drawn there as well. */
    expect(reviewPressPick([kindsOnly, flowsWaiting, both] as never[], { view: "flows" } as never, shown)).toBe(1);
    expect(reviewPressPick([kindsOnly, flowsDone, both, flowsWaiting] as never[], { view: "flows" } as never, shown)).toBe(2);
    /* None waiting there: its first item. */
    expect(reviewPressPick([kindsOnly, flowsDone] as never[], { view: "flows" } as never, shown)).toBe(1);
    /* A size: its first waiting item on the tab in view, else its first. */
    expect(reviewPressPick([kindsOnly, phone] as never[], { device: "phone" } as never, shown)).toBe(1);
    expect(reviewPressPick([phone, kindsOnly] as never[], { device: "desktop" } as never, shown)).toBe(1);
    expect(reviewPressPick([kindsOnly] as never[], { view: "explore" } as never, shown)).toBeNull();
  });
});
