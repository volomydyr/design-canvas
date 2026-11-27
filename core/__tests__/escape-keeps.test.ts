// @vitest-environment jsdom
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

(globalThis as { React?: typeof React }).React = React;
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import type { CanvasComment } from "../types";

const { CommentLayer, NoteBoxContext } = await import("../canvas-comments");

/**
 * Escape never throws unsaved words away (`draft-keep.tsx`): a new comment's box, an edit and an answer closed by Escape with
 * something written leave it as a kept draft where they stand, wherever the focus was; an empty box simply closes; opening the
 * comment's box again brings an edit or an answer back as it was.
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
  handedOffAt: null,
  ...extra,
});
const REGION = { xPct: 40, yPct: 40, wPct: 20, hPct: 10 };
const AT = { view: "kinds", device: "desktop" as const, screenId: "home", groupId: "f" };

describe("Escape keeps what is written", () => {
  let host: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    window.sessionStorage.clear();
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.restoreAllMocks();
  });

  type Api = NonNullable<React.ContextType<typeof NoteBoxContext>>;
  const api = (over: Partial<Api> = {}): Api => ({
    canvas: "trips",
    mapped: false,
    sendReply: vi.fn(async () => ({ ok: true, status: 200, listening: true, error: null })),
    loadReplies: vi.fn(async () => []),
    undoApprove: vi.fn(),
    reportDraft: vi.fn(),
    leaveDraft: vi.fn(),
    takeKeptDraft: vi.fn(),
    openNow: vi.fn(),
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
  const escapeFrom = (node: Element | null) =>
    act(() => {
      (node ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });

  it("a new comment's box with words closes and its words wait, from its field or from outside it; an empty one just closes", () => {
    for (const from of ["field", "outside"] as const) {
      const value = api({ keptHere: [{ ...AT, kind: "new", region: REGION, words: "Half written" }] });
      render([], null, value);
      escapeFrom(from === "field" ? host.querySelector("[data-canvas-draft-box] textarea") : document.body);
      expect(host.querySelector("[data-canvas-draft-box]"), from).toBeNull();
      expect(value.reportDraft).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ kind: "new", words: "Half written", region: REGION }));
      expect(value.leaveDraft, from).toHaveBeenCalledTimes(1);
      act(() => root.unmount());
      root = createRoot(host);
    }
    const empty = api({ keptHere: [{ ...AT, kind: "new", region: REGION, words: "  " }] });
    render([], null, empty);
    escapeFrom(host.querySelector("[data-canvas-draft-box] textarea"));
    expect(host.querySelector("[data-canvas-draft-box]")).toBeNull();
    expect(empty.leaveDraft).not.toHaveBeenCalled();
  });

  it("an edit closes with its words waiting, and opening the box again brings them back", () => {
    const closed: Array<string | null> = [];
    const value = api({ keptHere: [{ ...AT, kind: "edit", id: "c1", words: "Rewritten" }] });
    render([note("c1")], "c1", value, (id) => closed.push(id));
    escapeFrom(host.querySelector("[data-canvas-pin-open] textarea"));
    expect(closed).toEqual([null]);
    expect(value.reportDraft).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ kind: "edit", id: "c1", words: "Rewritten" }));
    expect(value.leaveDraft).toHaveBeenCalledTimes(1);
    act(() => root.unmount());
    root = createRoot(host);
    /* Opened again where it waits: the edit is back. */
    const waiting = { ...AT, kind: "edit" as const, id: "c1", words: "Rewritten" };
    const again = api({ waitingHere: [waiting] });
    render([note("c1")], null, again);
    render([note("c1")], "c1", again);
    expect(again.takeKeptDraft).toHaveBeenCalledWith(waiting);
    expect((host.querySelector("[data-canvas-pin-open] textarea") as HTMLTextAreaElement | null)?.value).toBe("Rewritten");
  });

  /* The canvas's side of a waiting draft: listed where it waits until taken back, then gone, as `canvas-view.tsx` keeps them. */
  const Waiting = ({ first, open, base }: { first: Array<Parameters<NonNullable<Api["takeKeptDraft"]>>[0]>; open: string | null; base: Api }) => {
    const [here, setHere] = React.useState(first);
    const value = React.useMemo(
      () => ({ ...base, waitingHere: here, takeKeptDraft: (taken: (typeof first)[number]) => { base.takeKeptDraft?.(taken); setHere((was) => was.filter((one) => one !== taken)); } }),
      [base, here],
    );
    return createElement(
      NoteBoxContext.Provider,
      { value },
      createElement(CommentLayer, {
        w: 1000,
        h: 800,
        picture: null,
        target: { screenId: "home", groupId: "f" },
        pins: [{ comment: asked, n: 1 }],
        nextNumber: 2,
        commenting: false,
        onSave: async () => {},
        onDeletePin: () => {},
        onEditPin: async () => {},
        onFeedback: async () => {},
        openPin: open,
        onOpenPin: () => {},
      }),
    );
  };
  const asked = note("c4", { handedOffAt: SENT, question: { text: "Which one?", at: SENT, options: ["First", "Second"] } });

  it("an answer kept by Escape opens again with its words once the canvas has let it go, by its pin or by Send's line", async () => {
    /* Both ways back set the open comment (`goToDraft` opens a waiting answer in view by its id), so both go through this path. */
    const waiting = { ...AT, kind: "answer" as const, id: "c4", words: "The first, smaller", picked: 1 };
    const base = api();
    act(() => root.render(createElement(Waiting, { first: [waiting], open: null, base })));
    act(() => root.render(createElement(Waiting, { first: [waiting], open: "c4", base })));
    await act(async () => {
      await new Promise((done) => setTimeout(done, 60));
    });
    expect(base.takeKeptDraft).toHaveBeenCalledWith(waiting);
    expect((host.querySelector("[data-canvas-reply-field]") as HTMLTextAreaElement | null)?.value).toBe("The first, smaller");
  });

  it("an answer already on its way is no draft: Escape right after its Send closes the box and keeps nothing", async () => {
    let answer = (_: { ok: boolean; status: number; listening: boolean; error: null }) => {};
    const value = api({ sendReply: vi.fn(() => new Promise((done) => (answer = done))) });
    const closed = vi.fn();
    render([asked], "c4", value, closed);
    await act(async () => {
      const field = host.querySelector("[data-canvas-reply-field]") as HTMLTextAreaElement;
      const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
      set.call(field, "The first, smaller");
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => (host.querySelector("[data-canvas-reply-send]") as HTMLButtonElement).click());
    escapeFrom(document.body);
    expect(closed).toHaveBeenCalledWith(null);
    /* Kept would mean left as a draft where it stands (`leaveDraft`). */
    expect(value.leaveDraft).not.toHaveBeenCalled();
    await act(async () => answer({ ok: true, status: 200, listening: true, error: null }));
  });

  it("an answer closes with its words waiting, from its field or from outside it, and comes back in its field", () => {
    for (const from of ["field", "outside"] as const) {
      const value = api({ keptHere: [{ ...AT, kind: "answer", id: "c4", words: "The first, smaller", picked: 1 }] });
      render([asked], "c4", value);
      escapeFrom(from === "field" ? host.querySelector("[data-canvas-reply-field]") : document.body);
      expect(value.reportDraft, from).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ kind: "answer", id: "c4", words: "The first, smaller" }));
      expect(value.leaveDraft, from).toHaveBeenCalledTimes(1);
      act(() => root.unmount());
      root = createRoot(host);
    }
    const waiting = { ...AT, kind: "answer" as const, id: "c4", words: "The first, smaller", picked: 1 };
    const again = api({ waitingHere: [waiting] });
    render([asked], null, again);
    render([asked], "c4", again);
    expect((host.querySelector("[data-canvas-reply-field]") as HTMLTextAreaElement).value).toBe("The first, smaller");
    expect(again.takeKeptDraft).toHaveBeenCalledWith(waiting);
  });
});
