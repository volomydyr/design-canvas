// @vitest-environment jsdom
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/* JSX compiles to `React.createElement` with nothing configured, so the layer is loaded once React is global. */
(globalThis as { React?: typeof React }).React = React;
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import type { CanvasComment } from "../types";

const { CommentLayer, NoteBoxContext } = await import("../canvas-comments");
const { PICTURES_NOT_KEPT, readKeptDrafts, unsavedLine, writeKeptDrafts } = await import("../draft-keep");

/**
 * A comment being written is kept when its screen goes out of view and comes back as it was (`draft-keep.tsx`):
 *   - this browser tab keeps its words and area across a refresh, not its pictures, and says it had some;
 *   - a layer going out of view hands its draft to the canvas, pictures and all; a new comment's empty box is no draft;
 *   - the layer that draws the screen again takes the draft back: a new comment's box with its words, an edit in its comment's open
 *     box, an answer in its field, and the line about pictures a refresh did not keep.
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

describe("a comment being written is kept out of view", () => {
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
    ...over,
  });
  const render = (pins: CanvasComment[], open: string | null, value: Api, commenting = false) =>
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
            commenting,
            onSave: async () => {},
            onDeletePin: () => {},
            onEditPin: async () => {},
            onFeedback: async () => {},
            openPin: open,
            onOpenPin: () => {},
          }),
        ),
      ),
    );

  it("keeps the words and the area across a refresh of this tab, not the pictures, and says it had some", () => {
    const draft = { view: "kinds", device: "desktop" as const, screenId: "home", groupId: "f", kind: "new" as const, region: REGION, words: "Kept", pictures: [{ key: "a", url: "blob:a", name: "a.png" }] };
    writeKeptDrafts("trips", [draft, { ...draft, view: "flows", pictures: undefined }]);
    expect(readKeptDrafts("trips")).toEqual([
      { ...draft, pictures: undefined, picturesLost: true },
      { ...draft, view: "flows", pictures: undefined, picturesLost: false },
    ]);
    writeKeptDrafts("trips", []);
    expect(readKeptDrafts("trips")).toEqual([]);
    expect([unsavedLine(1), unsavedLine(2)]).toEqual(["1 unsaved comment is not included", "2 unsaved comments are not included"]);
  });

  it("hands its draft to the canvas when it goes out of view, and an empty new box is no draft", () => {
    const reportDraft = vi.fn();
    const leaveDraft = vi.fn();
    const kept = { view: "kinds", device: "desktop" as const, screenId: "home", groupId: "f", kind: "new" as const, region: REGION, words: "Half written" };
    render([], null, api({ keptHere: [kept], reportDraft, leaveDraft, takeKeptDraft: vi.fn() }));
    expect((host.querySelector("[data-canvas-draft-box] textarea") as HTMLTextAreaElement).value).toBe("Half written");
    act(() => root.unmount());
    root = createRoot(host);
    expect(reportDraft).toHaveBeenLastCalledWith(expect.any(String), expect.objectContaining({ kind: "new", words: "Half written", region: REGION }));
    expect(leaveDraft).toHaveBeenCalledTimes(1);
    /* An empty box: nothing kept. */
    const reportEmpty = vi.fn();
    const leaveEmpty = vi.fn();
    render([], null, api({ keptHere: [{ ...kept, words: "  " }], reportDraft: reportEmpty, leaveDraft: leaveEmpty, takeKeptDraft: vi.fn() }));
    expect(host.querySelector("[data-canvas-draft-box]")).not.toBeNull();
    act(() => root.unmount());
    root = createRoot(host);
    expect(reportEmpty).toHaveBeenLastCalledWith(expect.any(String), null);
    expect(leaveEmpty).not.toHaveBeenCalled();
  });

  it("takes a kept draft back as it was: a new comment, an edit in its open box, an answer, and the line about lost pictures", () => {
    const takeKeptDraft = vi.fn();
    const openNow = vi.fn();
    const at = { view: "kinds", device: "desktop" as const, screenId: "home", groupId: "f" };
    render([], null, api({ keptHere: [{ ...at, kind: "new", region: REGION, words: "New words", picturesLost: true }], takeKeptDraft, reportDraft: vi.fn() }));
    expect((host.querySelector("[data-canvas-draft-box] textarea") as HTMLTextAreaElement).value).toBe("New words");
    expect(host.querySelector("[data-canvas-draft-box] [data-canvas-pictures-lost]")?.textContent).toBe(PICTURES_NOT_KEPT);
    expect(takeKeptDraft).toHaveBeenCalled();
    act(() => root.unmount());
    root = createRoot(host);
    render([note("c1")], "c1", api({ keptHere: [{ ...at, kind: "edit", id: "c1", words: "Rewritten" }], takeKeptDraft, openNow, reportDraft: vi.fn() }));
    expect(openNow).toHaveBeenCalledWith("c1");
    expect((host.querySelector("[data-canvas-pin-open] textarea") as HTMLTextAreaElement).value).toBe("Rewritten");
    act(() => root.unmount());
    root = createRoot(host);
    const asked = note("c4", { handedOffAt: SENT, question: { text: "Which one?", at: SENT, options: ["First", "Second"] } });
    render([asked], "c4", api({ keptHere: [{ ...at, kind: "answer", id: "c4", words: "The first, smaller", picked: 1 }], takeKeptDraft, openNow, reportDraft: vi.fn() }));
    expect((host.querySelector("[data-canvas-reply-field]") as HTMLTextAreaElement).value).toBe("The first, smaller");
    expect(host.querySelector('[data-canvas-option="1"]')?.getAttribute("aria-checked")).toBe("true");
  });
});
