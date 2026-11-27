// @vitest-environment jsdom
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/* JSX compiles to `React.createElement` with nothing configured, so the layer is loaded once React is global. */
(globalThis as { React?: typeof React }).React = React;
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import type { CanvasComment } from "../types";

const { ANSWER_SENT, NOTE_GHOST, CommentLayer, NoteBoxContext, OPTIONS_MAX_H, PICK_OR_WRITE, noteTone } = await import("../canvas-comments");
const { REVIEW_GREEN } = await import("../canvas-review");
const { HandoffButton, NO_AGENT_WAITING } = await import("../canvas-handoff");
const { MOTION_MS, PANEL_MOTION } = await import("../canvas-motion");

/**
 * A note's box, by the note's state:
 *   - its outline and pin are red while the note waits for the agent (written, sent, reopened, answered back) and in the Comments
 *     to Review green while it waits for the reviewer (worked, or holding the agent's question);
 *   - the agent's question is marked as a question for the reviewer, offers no Approve or Dismiss, and has the options, one field
 *     and Send; the options of an answer are answered the same way;
 *   - Send with nothing picked and nothing typed shows one line under the field and stays pressable; a pick, a pick with words and
 *     words alone are sent as such; once sent the box shows what was sent, with Change until the agent took it and Copy when no
 *     agent is waiting;
 *   - (a note worked by removing its frame is closed with it: notes-review-row.test.ts).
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
const asked = (extra: Partial<CanvasComment> = {}) =>
  note("c4", { question: { text: "Should it follow the title, or stay in the corner?", at: SENT, options: ["Follow the title", "Stay in the corner", "Hide it"] }, ...extra });

describe("a note's box", () => {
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
    vi.unstubAllGlobals();
  });

  type Api = React.ContextType<typeof NoteBoxContext>;
  const api = (over: Partial<NonNullable<Api>> = {}): NonNullable<Api> => ({
    canvas: "trips",
    mapped: false,
    sendReply: vi.fn(async () => ({ ok: true, status: 200, listening: true, error: null })),
    loadReplies: vi.fn(async () => []),
    ...over,
  });
  const render = (pins: CanvasComment[], open: string | null, value: Api = api(), handlers: Partial<Record<"onDeletePin" | "onEditPin", unknown>> = {}) =>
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
            onDeletePin: (handlers.onDeletePin as () => void) ?? (() => {}),
            onEditPin: (handlers.onEditPin as () => Promise<void>) ?? (async () => {}),
            onFeedback: async () => {},
            openPin: open,
            onOpenPin: () => {},
          }),
        ),
      ),
    );
  const buttons = () => [...host.querySelectorAll("button")].map((one) => one.textContent?.trim());
  const button = (name: string) => [...host.querySelectorAll("button")].find((one) => one.textContent?.trim() === name)!;
  const option = (n: number) => host.querySelector(`[data-canvas-option="${n}"]`) as HTMLElement;
  const type = (text: string) => {
    const field = host.querySelector("textarea") as HTMLTextAreaElement;
    const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
    act(() => {
      set.call(field, text);
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
  };

  it("offers Delete on a note holding the agent's question, asked or answered, as on a waiting note, and deletes it at once", () => {
    for (const one of [asked(), asked({ question: { ...asked().question!, reply: { option: 2, text: null, at: SENT } } })]) {
      const deleted = vi.fn();
      render([one], "c4", api(), { onDeletePin: deleted });
      expect(buttons()).toContain("Delete");
      act(() => button("Delete").click());
      expect(deleted).toHaveBeenCalledWith("c4");
    }
    /* A worked note whose answer offers options is the reviewer's to answer, not to delete: no Delete there. */
    const choosing = note("c5", { consumedAt: "2026-11-03T00:00:00Z", answer: { text: "Two ways:", at: SENT, options: ["Save", "Keep"] } });
    render([choosing], "c5");
    expect(buttons()).not.toContain("Delete");
  });

  it("draws a note waiting for the agent red and one waiting for the reviewer green, its pin too", () => {
    const written = note("c1", { handedOffAt: null });
    const sent = note("c2");
    const worked = note("c3", { consumedAt: "2026-11-03T00:00:00Z" });
    const replied = asked({ question: { ...asked().question!, reply: { option: 1, text: null, at: SENT } } });
    expect([written, sent, worked, asked(), replied].map(noteTone)).toEqual(["red", "red", "green", "green", "red"]);
    render([written, worked], null);
    const tones = [...host.querySelectorAll("[data-canvas-outline-tone]")].map((one) => one.getAttribute("data-canvas-outline-tone"));
    expect(tones).toEqual(["red", "green"]);
    const [redOutline, greenOutline] = [...host.querySelectorAll("[data-canvas-outline-tone]")] as HTMLElement[];
    expect(greenOutline.style.boxShadow).toContain(REVIEW_GREEN.replace(/ /g, " "));
    expect(redOutline.style.boxShadow).not.toContain("154");
    const pins = [...host.querySelectorAll("[data-canvas-pin]")] as HTMLElement[];
    expect(pins.map((one) => one.getAttribute("data-canvas-pin-tone"))).toEqual(["red", "green"]);
  });

  it("marks the agent's question for the reviewer, offers its options, one field and Send, and no Approve or Dismiss", () => {
    render([asked()], "c4");
    /* No badge: the note's words, then the Question line, the options and the field say it. */
    expect(host.querySelector("[data-canvas-question-mark]")).toBeNull();
    expect(host.textContent).not.toContain("Question for you");
    expect(host.querySelector("[data-canvas-question]")?.textContent).toContain("Should it follow the title, or stay in the corner?");
    expect(host.querySelectorAll('[role="radio"]').length).toBe(3);
    expect((host.querySelector("[data-canvas-options]") as HTMLElement).style.maxHeight).toBe(`${OPTIONS_MAX_H}px`);
    expect(host.querySelectorAll("textarea").length).toBe(1);
    expect((host.querySelector("textarea") as HTMLTextAreaElement).placeholder).toBe("Add a note, or write your own answer");
    expect(buttons()).not.toContain("Approve");
    expect(buttons()).not.toContain("Dismiss");
    expect(buttons()).toContain("Send");
    expect(buttons()).toContain("Edit");
  });

  it("with nothing picked and nothing typed, says so under the field and keeps Send pressable", async () => {
    const value = api();
    render([asked()], "c4", value);
    expect(button("Send").disabled).toBe(false);
    await act(async () => button("Send").click());
    expect(host.querySelector("[data-canvas-reply-missing]")?.textContent).toBe(PICK_OR_WRITE);
    expect(value.sendReply).not.toHaveBeenCalled();
    act(() => option(2).click());
    expect(host.querySelector("[data-canvas-reply-missing]")).toBeNull();
  });

  it("sends a pick alone, a pick with words, and words alone", async () => {
    for (const [pick, words, sent] of [
      [2, "", { option: 2, text: "" }],
      [1, "and a bit smaller", { option: 1, text: "and a bit smaller" }],
      [null, "Neither: leave it where it is", { option: null, text: "Neither: leave it where it is" }],
    ] as const) {
      const value = api();
      render([asked()], "c4", value);
      if (pick) act(() => option(pick).click());
      if (words) type(words);
      await act(async () => button("Send").click());
      expect(value.sendReply).toHaveBeenCalledWith("c4", sent);
      act(() => root.render(createElement("div")));
    }
  });

  it("picking the picked option again takes the pick back", () => {
    render([asked()], "c4");
    act(() => option(3).click());
    expect(option(3).getAttribute("aria-checked")).toBe("true");
    act(() => option(3).click());
    expect(option(3).getAttribute("aria-checked")).toBe("false");
  });

  it("once sent, shows what was sent: Change until the agent took it, Copy when no agent is waiting", async () => {
    const reply = { option: 2, text: "and smaller", at: "2026-11-03T00:00:00Z" };
    const sentNote = asked({ question: { ...asked().question!, reply } });
    const kept = api({ loadReplies: vi.fn(async () => [{ id: "c4", state: "kept" as const }]) });
    await act(async () => render([sentNote], "c4", kept));
    expect(host.querySelector("[data-canvas-question-mark]")).toBeNull();
    expect(host.querySelector('[data-canvas-option="2"]')?.hasAttribute("data-canvas-option-picked")).toBe(true);
    expect(host.querySelector("[data-canvas-reply-words]")?.textContent).toContain("You");
    expect(host.querySelector("[data-canvas-reply-words]")?.textContent).toContain("and smaller");
    expect(host.querySelector("[data-canvas-reply-words]")?.textContent).toContain("and smaller");
    expect(host.querySelector("[data-canvas-reply-status]")?.textContent).toBe(NO_AGENT_WAITING);
    expect(buttons()).toEqual(expect.arrayContaining(["Change", "Copy"]));
    expect(buttons()).not.toContain("Send");
    act(() => button("Change").click());
    expect(option(2).getAttribute("aria-checked")).toBe("true");
    expect((host.querySelector("textarea") as HTMLTextAreaElement).value).toBe("and smaller");

    act(() => root.render(createElement("div")));
    const taken = api({ loadReplies: vi.fn(async () => [{ id: "c4", state: "taken" as const }]) });
    await act(async () => render([sentNote], "c4", taken));
    expect(host.querySelector("[data-canvas-reply-status]")?.textContent).toBe(ANSWER_SENT);
    expect(buttons()).not.toContain("Change");
    expect(buttons()).not.toContain("Copy");
  });

  it("answers the options of a worked note's answer the same way, then shows the pick under the answer with Approve once worked again", async () => {
    const choosing = note("c5", { consumedAt: "2026-11-03T00:00:00Z", answer: { text: "Two that fit:", at: SENT, options: ["Save", "Keep"] } });
    render([choosing], "c5");
    expect(host.querySelectorAll('[role="radio"]').length).toBe(2);
    expect(buttons()).toContain("Send");
    expect(buttons()).not.toContain("Approve");
    const worked = { ...choosing, answer: { ...choosing.answer!, reply: { option: null, text: "Done", at: SENT } }, consumedAt: "2026-11-05T00:00:00Z" };
    render([worked], "c5");
    expect(host.querySelector("[data-canvas-reply-words] [data-canvas-piece-label]")?.textContent).toBe("You");
    expect(host.querySelector("[data-canvas-reply-words]")?.textContent).toContain("Done");
    expect(buttons()).toEqual(expect.arrayContaining(["Dismiss", "Approve", "Approve & Next"]));
  });

  it("appears and leaves with the motion of the Hand Off menu, staying mounted through its exit", async () => {
    vi.useFakeTimers();
    try {
      const one = note("c8");
      render([one], "c8");
      const surface = host.querySelector("[data-canvas-pin-open] [data-canvas-note-surface]") as HTMLElement;
      for (const token of PANEL_MOTION.split(" ")) expect(surface.classList.contains(token)).toBe(true);
      expect(surface.style.transitionDuration).toBe(`${MOTION_MS}ms`);
      /* The Hand Off menu's panel carries the same tokens. */
      const menuHost = document.createElement("div");
      document.body.append(menuHost);
      const menuRoot = createRoot(menuHost);
      const prompt = { text: "x", summary: "1 comment to send", waiting: [] } as unknown as Parameters<typeof HandoffButton>[0]["prompt"];
      act(() => menuRoot.render(createElement(HandoffButton, { prompt, canvas: "trips", onClearAll: () => {} })));
      act(() => (menuHost.querySelector('[aria-label="More send options"]') as HTMLButtonElement).click());
      const panel = menuHost.querySelector("[data-open]") as HTMLElement;
      for (const token of PANEL_MOTION.split(" ")) expect(panel.classList.contains(token)).toBe(true);
      act(() => menuRoot.unmount());
      menuHost.remove();

      /* Closed: still drawn while it fades, no longer the open box, then gone. */
      render([one], null);
      expect(host.querySelector("[data-canvas-pin-open]")).toBeNull();
      const leaving = host.querySelector('[data-canvas-pin-leaving="c8"] [data-canvas-note-surface]');
      expect(leaving?.getAttribute("data-open")).toBe("false");
      await act(async () => vi.advanceTimersByTime(MOTION_MS + 10));
      expect(host.querySelector("[data-canvas-pin-leaving]")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("hides the open note's highlight, its outline and its pin, with the eye until the box closes; other notes stay", () => {
    const open = note("c9");
    const other = note("c10", { region: { xPct: 60, yPct: 60, wPct: 20, hPct: 20 } });
    render([open, other], "c9");
    const outlines = () => host.querySelectorAll("[data-canvas-outline-tone]").length;
    const eye = () => host.querySelector('[data-canvas-highlight-toggle="c9"]') as HTMLButtonElement;
    expect(outlines()).toBe(2);
    expect(eye().getAttribute("aria-label")).toBe("Hide highlight");
    act(() => eye().click());
    expect(outlines()).toBe(1);
    expect(host.querySelector("[data-canvas-outline-current]")).toBeNull();
    expect(eye().getAttribute("aria-label")).toBe("Show highlight");
    expect(eye().getAttribute("aria-pressed")).toBe("true");
    expect(host.querySelector('[data-canvas-pin="c9"]')).toBeNull();
    expect(host.querySelector('[data-canvas-pin="c10"]')).not.toBeNull();
    /* The box stays where it is and keeps the focus on the eye. */
    expect(host.querySelector('[data-canvas-pin-open="c9"]')).not.toBeNull();
    act(() => eye().click());
    expect(outlines()).toBe(2);
    expect(host.querySelector('[data-canvas-pin="c9"]')).not.toBeNull();
    act(() => eye().click());
    expect(outlines()).toBe(1);
    /* Closing the box brings it back; opening it again starts shown. */
    render([open, other], null);
    expect(outlines()).toBe(2);
    expect(host.querySelector('[data-canvas-pin="c9"]')).not.toBeNull();
    render([open, other], "c9");
    expect(outlines()).toBe(2);
    expect(eye().getAttribute("aria-label")).toBe("Hide highlight");
  });

  it("offers the eye in every state of the box", () => {
    const states = [
      note("c11", { handedOffAt: null }),
      note("c12", { consumedAt: "2026-11-03T00:00:00Z" }),
      asked(),
      note("c13", { consumedAt: "2026-11-03T00:00:00Z", answer: { text: "Two:", at: SENT, options: ["A", "B"] } }),
      asked({ question: { ...asked().question!, reply: { option: 1, text: null, at: SENT } } }),
    ];
    for (const one of states) {
      render([one], one.id);
      expect(host.querySelector(`[data-canvas-highlight-toggle="${one.id}"]`), one.id).not.toBeNull();
      act(() => root.render(createElement("div")));
    }
  });

  it("opening another note on the same frame fades the open box out while the other fades in", async () => {
    vi.useFakeTimers();
    try {
      const one = note("c20");
      const two = note("c21", { region: { xPct: 60, yPct: 60, wPct: 20, hPct: 20 } });
      render([one, two], "c20");
      render([one, two], "c21");
      /* Both drawn at once: the first leaving, the second opening. */
      expect(host.querySelector('[data-canvas-pin-leaving="c20"] [data-canvas-note-surface]')?.getAttribute("data-open")).toBe("false");
      expect(host.querySelector('[data-canvas-pin-open="c21"]')).not.toBeNull();
      await act(async () => vi.advanceTimersByTime(50));
      expect(host.querySelector('[data-canvas-pin-open="c21"] [data-canvas-note-surface]')?.getAttribute("data-open")).toBe("true");
      for (const token of PANEL_MOTION.split(" "))
        expect((host.querySelector('[data-canvas-pin-open="c21"] [data-canvas-note-surface]') as HTMLElement).classList.contains(token)).toBe(true);
      await act(async () => vi.advanceTimersByTime(MOTION_MS + 10));
      expect(host.querySelector("[data-canvas-pin-leaving]")).toBeNull();
      expect(host.querySelector('[data-canvas-pin-open="c21"]')).not.toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("the question's footer: the eye alone on the left, then Delete, Edit and Send on the right, in that tab order", () => {
    render([asked()], "c4");
    const row = host.querySelector('[data-canvas-choices="c4"] > div:last-child') as HTMLElement;
    const parts = [...row.children].map((one) =>
      one.matches("span.flex-1") ? "space" : one.querySelector("[data-canvas-highlight-toggle]") ? "eye" : (one.textContent ?? "").trim(),
    );
    expect(parts).toEqual(["eye", "space", "Delete", "Edit", "Send"]);
    const focusable = [...row.querySelectorAll("button")].map((one) => one.getAttribute("aria-label") ?? one.textContent?.trim());
    expect(focusable).toEqual(["Hide highlight", "Delete", "Edit", "Send"]);
    /* The quiet text button Dismiss is beside Approve. */
    expect((row.querySelector("[data-canvas-note-edit]") as HTMLElement).className).toBe(NOTE_GHOST);
  });
});
