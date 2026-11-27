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
 * A round's answer is its words (`CanvasComment.history`). A record that holds anything else there (an object, as an older lab
 * fixture wrote) never stops the page: the round opens, its words show, and nothing is drawn for that answer; in the open box
 * and in the read-only box beside a draft alike.
 */
const SENT = "2026-11-02T10:00:00.000Z";
const malformed = {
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
  history: [{ note: "Earlier words", at: "2026-11-01T09:00:00.000Z", answer: { text: "First try", at: SENT } }],
} as unknown as CanvasComment;

describe("a round whose answer is not words", () => {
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
  });
  const render = (open: string | null, peek: string | null, drafting: boolean) =>
    act(() =>
      root.render(
        createElement(
          NoteBoxContext.Provider,
          {
            value: {
              canvas: "trips",
              mapped: false,
              sendReply: vi.fn(async () => ({ ok: true, status: 200, listening: true, error: null })),
              loadReplies: vi.fn(async () => []),
              undoApprove: vi.fn(),
              drafting,
              peek,
              setPeek: vi.fn(),
            },
          },
          createElement(CommentLayer, {
            w: 1000,
            h: 800,
            picture: null,
            target: { screenId: "home", groupId: "f" },
            pins: [{ comment: malformed, n: 1 }],
            nextNumber: 2,
            commenting: false,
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
  /* The earlier round, shown by its tab. */
  const openRound = () => act(() => (host.querySelector("[data-canvas-round-tab='1']") as HTMLButtonElement).click());

  it("opens in the comment's box with its words, and draws nothing for that answer", async () => {
    render("c1", null, false);
    await act(async () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(undefined)))));
    openRound();
    const box = host.querySelector("[data-canvas-pin-open='c1']")?.textContent ?? "";
    expect(box).toContain("Earlier words");
    expect(box).not.toContain("First try");
    expect(box).toContain("Shortened it");
  });

  it("opens in the read-only box beside a draft the same way", async () => {
    render(null, "c1", true);
    await act(async () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(undefined)))));
    openRound();
    const box = host.querySelector("[data-canvas-peek='c1']")?.textContent ?? "";
    expect(box).toContain("Earlier words");
    expect(box).not.toContain("First try");
  });
});
