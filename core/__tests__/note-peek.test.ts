// @vitest-environment jsdom
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/* JSX compiles to `React.createElement` with nothing configured, so the layer is loaded once React is global. */
(globalThis as { React?: typeof React }).React = React;
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import type { CanvasComment } from "../types";

const { CommentLayer, NoteBoxContext, PEEK_COPIED, PEEK_COPY, draftReplaceable } = await import("../canvas-comments");
const { placeBeside, BESIDE_GAP } = await import("../note-landing");

/**
 * Another comment while one is written, and a comment's outlined area:
 *   - while a draft is in progress, a pin pressed opens its comment read-only (`setPeek`), never as the open note; its own note's pin
 *     does nothing; pressed again, the read-only box closes;
 *   - the read-only box shows the words, the earlier rounds, the agent's answer or question with what was offered and answered, and
 *     the pictures, with a close X and one Copy, which copies the words and says Copied; nothing in it changes the comment (no Edit,
 *     Delete, Approve, Dismiss, Send, Change, Undo Approve, no field, nothing to pick);
 *   - Escape closes the read-only box first;
 *   - words typed as an answer are a draft (the canvas is told);
 *   - a click inside an outlined area opens that comment, the smallest one where areas overlap; a press that moves opens nothing;
 *   - the read-only box's place beside the draft (`placeBeside`).
 */
const SENT = "2026-11-02T10:00:00.000Z";
const note = (id: string, extra: Partial<CanvasComment> = {}): CanvasComment => ({
  id,
  flowId: "f",
  screenId: "home",
  label: "Home",
  route: "/",
  state: null,
  region: { xPct: 10, yPct: 10, wPct: 20, hPct: 20 },
  image: "",
  note: `words of ${id}`,
  createdAt: "2026-11-01T10:00:00.000Z",
  handedOffAt: SENT,
  ...extra,
});
const worked = note("c2", {
  note: "Make the title shorter",
  region: { xPct: 50, yPct: 50, wPct: 20, hPct: 10 },
  consumedAt: "2026-11-03T00:00:00Z",
  history: [{ note: "Earlier words", at: "2026-11-01T09:00:00.000Z", answer: "First try" }],
  answer: { text: "Two ways:", at: SENT, options: ["Shorten it", "Wrap it"] },
});
const asked = note("c3", {
  region: { xPct: 60, yPct: 10, wPct: 20, hPct: 10 },
  question: { text: "Which title do you mean?", at: SENT, options: ["The page title", "The card title"] },
});

describe("another comment while one is written", () => {
  let host: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  type Api = NonNullable<React.ContextType<typeof NoteBoxContext>>;
  const api = (over: Partial<Api> = {}): Api => ({
    canvas: "trips",
    mapped: false,
    sendReply: vi.fn(async () => ({ ok: true, status: 200, listening: true, error: null })),
    loadReplies: vi.fn(async () => []),
    undoApprove: vi.fn(),
    ...over,
  });
  const render = (pins: CanvasComment[], open: string | null, value: Api, onOpenPin: (id: string | null) => void = () => {}) =>
    act(() =>
      root.render(
        createElement(
          NoteBoxContext.Provider,
          { value },
          createElement(CommentLayer, {
            w: 1000,
            h: 800,
            picture: null,
            target: { screenId: "home", groupId: "f" },
            pins: pins.map((comment, at) => ({ comment, n: at + 1 })),
            nextNumber: pins.length + 1,
            commenting: false,
            onSave: async () => {},
            onDeletePin: () => {},
            onEditPin: async () => {},
            onFeedback: async () => {},
            openPin: open,
            onOpenPin,
          }),
        ),
      ),
    );
  const pin = (id: string) => host.querySelector(`[data-canvas-pin="${id}"]`) as HTMLButtonElement;
  const peek = () => host.querySelector("[data-canvas-peek]") as HTMLElement | null;

  it("opens a pressed comment read-only while a draft is written, never as the open note, and closes it on a second press", () => {
    const setPeek = vi.fn();
    const onOpenPin = vi.fn();
    render([note("c1"), worked], null, api({ drafting: true, setPeek, peek: null }), onOpenPin);
    act(() => pin("c2").click());
    expect(setPeek).toHaveBeenLastCalledWith("c2");
    expect(onOpenPin).not.toHaveBeenCalled();
    render([note("c1"), worked], null, api({ drafting: true, setPeek, peek: "c2" }), onOpenPin);
    act(() => pin("c2").click());
    expect(setPeek).toHaveBeenLastCalledWith(null);
    /* The note being drafted in its own open box: its pin does nothing. */
    setPeek.mockClear();
    render([note("c1"), worked], "c1", api({ drafting: true, setPeek, peek: null }), onOpenPin);
    act(() => pin("c1").click());
    expect(setPeek).not.toHaveBeenCalled();
    expect(onOpenPin).not.toHaveBeenCalled();
    /* With no draft, a pin opens its note as always. */
    render([note("c1"), worked], null, api({ drafting: false, setPeek }), onOpenPin);
    act(() => pin("c2").click());
    expect(onOpenPin).toHaveBeenCalledWith("c2");
    expect(setPeek).not.toHaveBeenCalled();
  });

  it("shows the words, rounds, answer and what was offered, with a close X and one Copy, and nothing that changes the comment", () => {
    for (const one of [worked, asked]) {
      render([note("c1"), one], null, api({ drafting: true, peek: one.id, setPeek: vi.fn() }));
      const box = peek()!;
      expect(box.getAttribute("data-canvas-peek")).toBe(one.id);
      expect(host.querySelector("[data-canvas-pin-open]")).toBeNull();
      expect(box.querySelector("[data-canvas-peek-words]")?.textContent).toBe(one.note);
      const words = [...box.querySelectorAll("button")].map((button) => button.textContent?.trim() || button.getAttribute("aria-label"));
      expect(words.filter((word) => !/^Round \d+$/.test(word ?? ""))).toEqual(["Close", PEEK_COPY]);
      for (const changing of ["Edit", "Delete", "Approve", "Approve & Next", "Dismiss", "Send", "Change", "Undo Approve", "Save"])
        expect(words).not.toContain(changing);
      expect(box.querySelector("textarea, input, [role='radio'], button[data-canvas-option]")).toBeNull();
      /* What was offered is shown, not offered to pick. */
      expect(box.querySelectorAll("[data-canvas-option]").length).toBe(2);
      expect(box.className + box.innerHTML).toContain("select-text");
    }
    expect(peek()!.querySelector("[data-canvas-question]")?.textContent).toContain("Which title do you mean?");
    render([note("c1"), worked], null, api({ drafting: true, peek: "c2", setPeek: vi.fn() }));
    expect(peek()!.querySelector("[data-canvas-answer]")?.textContent).toContain("Two ways:");
    expect(peek()!.textContent).not.toContain("Earlier words");
    act(() => (peek()!.querySelector("[data-canvas-round-tab='1']") as HTMLButtonElement).click());
    expect(peek()!.textContent).toContain("Earlier words");
    expect(peek()!.textContent).toContain("First try");
    expect(peek()!.querySelector("[aria-expanded]")).toBeNull();
  });

  it("copies the words with Copy, which then says Copied, and Escape closes the read-only box first", async () => {
    const writeText = vi.fn(async () => {});
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    const setPeek = vi.fn();
    render([note("c1"), worked], null, api({ drafting: true, peek: "c2", setPeek }));
    const copy = peek()!.querySelector("[data-canvas-peek-copy]") as HTMLButtonElement;
    await act(async () => copy.click());
    expect(writeText).toHaveBeenCalledWith("Make the title shorter");
    expect(copy.textContent).toBe(PEEK_COPIED);
    const escape = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    act(() => {
      document.body.dispatchEvent(escape);
    });
    expect(setPeek).toHaveBeenCalledWith(null);
    expect(escape.defaultPrevented).toBe(true);
  });

  it("tells the canvas that words typed as an answer are a draft", () => {
    const setDrafting = vi.fn();
    render([asked], "c3", api({ setDrafting }));
    expect(setDrafting).toHaveBeenLastCalledWith(expect.any(String), false);
    const field = host.querySelector("[data-canvas-reply-field]") as HTMLTextAreaElement;
    const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
    act(() => {
      set.call(field, "The page title");
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(setDrafting).toHaveBeenLastCalledWith(expect.any(String), true);
  });

  it("opens the comment whose outlined area is clicked, the smallest where areas overlap, and nothing for a press that moves", () => {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ left: 0, top: 0, width: 1000, height: 800, right: 1000, bottom: 800, x: 0, y: 0, toJSON: () => ({}) } as DOMRect);
    const big = note("c1", { region: { xPct: 10, yPct: 10, wPct: 50, hPct: 50 } });
    const small = note("c2", { region: { xPct: 20, yPct: 20, wPct: 10, hPct: 10 } });
    const onOpenPin = vi.fn();
    render([big, small], null, api(), onOpenPin);
    const click = (from: [number, number], to: [number, number]) => {
      const target = host.querySelector("[data-canvas-pin]")!.parentElement!.parentElement!.parentElement!;
      act(() => {
        target.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0, clientX: from[0], clientY: from[1] }));
        target.dispatchEvent(new MouseEvent("pointerup", { bubbles: true, button: 0, clientX: to[0], clientY: to[1] }));
      });
    };
    click([250, 200], [250, 200]);
    expect(onOpenPin).toHaveBeenLastCalledWith("c2");
    click([450, 400], [451, 401]);
    expect(onOpenPin).toHaveBeenLastCalledWith("c1");
    onOpenPin.mockClear();
    click([450, 400], [480, 420]);
    click([900, 750], [900, 750]);
    expect(onOpenPin).not.toHaveBeenCalled();
  });
});

describe("the read-only box's place beside the draft", () => {
  const free = { top: 80, bottom: 820, left: 0, right: 1440 };
  const view = { w: 1440, h: 900 };
  const box = { w: 468, h: 200 };
  const overlaps = (at: { x: number; y: number }, d: { x: number; y: number; w: number; h: number }) =>
    at.x < d.x + d.w && at.x + box.w > d.x && at.y < d.y + d.h && at.y + box.h > d.y;

  it("stays under its area when that covers nothing of the draft", () => {
    const at = placeBeside({ free, view, draft: { x: 900, y: 100, w: 468, h: 240 }, box, below: { x: 200, y: 300 }, above: { x: 200, y: 50 } });
    expect(at).toEqual({ x: 200, y: 300, covers: false });
  });

  it("goes above its area, then beside, under or over the draft, never over it", () => {
    const draft = { x: 200, y: 300, w: 468, h: 240 };
    const above = placeBeside({ free, view, draft, box, below: { x: 220, y: 320 }, above: { x: 220, y: 90 } });
    expect(above).toEqual({ x: 220, y: 92, covers: false });
    const tall = { x: 200, y: 150, w: 468, h: 500 };
    const beside = placeBeside({ free, view, draft: tall, box, below: { x: 220, y: 400 }, above: { x: 220, y: 50 } });
    expect(beside).toEqual({ x: tall.x + tall.w + BESIDE_GAP, y: 400, covers: false });
    expect(overlaps(beside, tall)).toBe(false);
  });

  it("in a small window stacks them, and says when nothing but an overlap is left", () => {
    const small = { top: 60, bottom: 640, left: 0, right: 820 };
    const draft = { x: 100, y: 80, w: 468, h: 240 };
    const at = placeBeside({ free: small, view: { w: 820, h: 640 }, draft, box, below: { x: 120, y: 200 }, above: { x: 120, y: -50 } });
    expect(at.covers).toBe(false);
    expect(overlaps(at, draft)).toBe(false);
    const tiny = placeBeside({ free: { top: 0, bottom: 400, left: 0, right: 500 }, view: { w: 500, h: 400 }, draft: { x: 10, y: 10, w: 468, h: 300 }, box, below: { x: 20, y: 100 }, above: { x: 20, y: -100 } });
    expect(tiny.covers).toBe(true);
  });
});

describe("a new comment's empty box gives way to an area drawn again", () => {
  it("is replaceable only while it holds no words and no picture", () => {
    expect(draftReplaceable("", 0)).toBe(true);
    expect(draftReplaceable("   \n\t ", 0)).toBe(true);
    expect(draftReplaceable("a", 0)).toBe(false);
    expect(draftReplaceable(" a ", 0)).toBe(false);
    expect(draftReplaceable("", 1)).toBe(false);
  });
});
