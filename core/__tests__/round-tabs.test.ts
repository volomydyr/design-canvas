// @vitest-environment jsdom
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/* JSX compiles to `React.createElement` with nothing configured, so the layer is loaded once React is global. */
(globalThis as { React?: typeof React }).React = React;
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import type { CanvasComment } from "../types";

const { CommentLayer, NoteBoxContext, YOU_LABEL, AGENT_LABEL } = await import("../canvas-comments");

/**
 * A comment's rounds as tabs in its box:
 *   - one tab per round, only when there is more than one; a comment of one round has none;
 *   - every piece is labeled by who speaks in it, the reviewer ("You") or the agent ("Your agent"), and nothing else; no rule or
 *     border sets pieces apart, space does;
 *   - the box opens on the newest round, every time it opens, with what waits for the reviewer last and its actions;
 *   - an earlier round's tab shows that round read only, in order, with nothing to pick and no actions but the eye;
 *   - nothing in the box folds or expands;
 *   - the arrow keys, Home and End move between tabs;
 *   - words typed as an answer stay through a trip to another tab.
 */
const at = (day: number, hour = 10) => new Date(Date.UTC(2026, 10, day, hour)).toISOString();
const base = (extra: Partial<CanvasComment> = {}): CanvasComment => ({
  id: "c7",
  flowId: "f",
  screenId: "orders",
  label: "Orders",
  route: "/",
  state: null,
  region: { xPct: 10, yPct: 10, wPct: 40, hPct: 20 },
  image: "",
  note: "The order list is hard to scan when there are many orders",
  createdAt: at(1),
  handedOffAt: at(5),
  ...extra,
});
const HISTORY: NonNullable<CanvasComment["history"]> = [
  {
    note: "The order list is hard to scan when there are many orders",
    at: at(2),
    question: { text: "Should the customer names get bolder, or should lines separate groups of rows?", at: at(1, 12), options: ["Bolder names", "A line after every five rows", "Both"], reply: { option: 1, text: "Keep the dates grey", at: at(1, 13) } },
    answer: "Customer names are bold now and the dates are grey",
  },
  {
    note: "The status still gets lost at the end of the row",
    at: at(4),
    question: { text: "Where should the status sit?", at: at(3), options: ["Right after the name", "Under the name", "As a colored label at the end", "Leave it there and make it bolder"], reply: { option: null, text: "A colored label, but only for late orders", at: at(3, 11) } },
    answer: "Late orders carry a red label at the end of the row",
  },
];
const QUESTION = { text: "How should the late label look beside the price?", at: at(5, 12), options: ["Smaller, same red", "Outlined in red", "A red dot before the name"] };
const asking = () => base({ note: "The label is too loud next to the price", history: HISTORY, question: QUESTION, askedFor: at(5) });
const toApprove = () =>
  base({
    note: "The label is too loud next to the price",
    history: HISTORY,
    consumedAt: at(6),
    question: { ...QUESTION, reply: { option: 2, text: null, at: at(5, 13) } },
    answer: { text: "The late label is outlined now and sits left of the price", at: at(6) },
  });

describe("a comment's rounds as tabs", () => {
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
  });

  type Api = NonNullable<React.ContextType<typeof NoteBoxContext>>;
  const api: Api = {
    canvas: "orders",
    mapped: false,
    sendReply: vi.fn(async () => ({ ok: true, status: 200, listening: true, error: null })),
    loadReplies: vi.fn(async () => []),
    undoApprove: vi.fn(),
  };
  const render = (comment: CanvasComment, open: string | null = comment.id) =>
    act(() =>
      root.render(
        createElement(
          NoteBoxContext.Provider,
          { value: api },
          createElement(CommentLayer, {
            w: 1000,
            h: 800,
            picture: null,
            target: { screenId: "orders", groupId: "f" },
            pins: [{ comment, n: 7 }],
            nextNumber: 8,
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
  const box = () => host.querySelector("[data-canvas-pin-open]") as HTMLElement;
  const tabs = () => [...box().querySelectorAll<HTMLElement>("[role='tab']")];
  const selected = () => tabs().find((one) => one.getAttribute("aria-selected") === "true")?.textContent;
  const shownPanel = () => [...box().querySelectorAll<HTMLElement>("[role='tabpanel']")].find((one) => !one.hidden) as HTMLElement;
  const buttons = (within: Element) =>
    [...within.querySelectorAll<HTMLButtonElement>("button")].filter((one) => !one.closest("[hidden]")).map((one) => one.textContent?.trim() || one.getAttribute("aria-label"));
  const labels = (within: Element) => [...within.querySelectorAll("[data-canvas-piece-label]")].map((one) => one.textContent);
  const lines = () => [...box().querySelectorAll<HTMLElement>("*")].filter((one) => /(^|\s)(border-[tlrbxy]|border-\[|h-px)(\s|$)|(^|\s)border(\s|$)/.test(one.className && typeof one.className === "string" ? one.className : ""));
  const show = (n: number) => act(() => box().querySelector<HTMLElement>(`[data-canvas-round-tab="${n}"]`)!.click());

  it("a comment of one round has no tabs, and its pieces carry the same two labels", () => {
    render(base({ question: { text: "Bolder names, or lines between groups?", at: at(5, 12) }, askedFor: at(5) }));
    expect(box().querySelector("[role='tablist'], [role='tab'], [role='tabpanel']")).toBeNull();
    expect(labels(box())).toEqual([YOU_LABEL, AGENT_LABEL]);
    expect(lines()).toEqual([]);
    expect(box().querySelector("[data-canvas-question]")?.textContent).toContain("Bolder names, or lines between groups?");
  });

  it("opens on the newest round: its words, then the question with its options, field and actions", () => {
    render(asking());
    expect(tabs().map((one) => one.textContent)).toEqual(["Round 1", "Round 2", "Round 3"]);
    expect(box().querySelector("[role='tablist']")).not.toBeNull();
    expect(selected()).toBe("Round 3");
    const panel = shownPanel();
    expect(panel.getAttribute("data-canvas-round")).toBe("3");
    expect(labels(panel)).toEqual([YOU_LABEL, AGENT_LABEL]);
    expect(panel.textContent!.indexOf("The label is too loud")).toBeLessThan(panel.textContent!.indexOf("How should the late label look"));
    expect(panel.querySelectorAll("[role='radio']").length).toBe(3);
    expect(panel.querySelector("textarea")).not.toBeNull();
    expect(buttons(panel)).toEqual(expect.arrayContaining(["Hide highlight", "Delete", "Edit", "Send"]));
  });

  it("an earlier round's tab shows that round read only, in order, with only the eye and the X", () => {
    render(asking());
    show(1);
    expect(selected()).toBe("Round 1");
    const panel = shownPanel();
    expect(panel.getAttribute("data-canvas-round")).toBe("1");
    expect(labels(panel)).toEqual([YOU_LABEL, AGENT_LABEL, YOU_LABEL, AGENT_LABEL]);
    expect(panel.querySelector("[data-canvas-reply-words]")?.textContent).toContain("Bolder names. Keep the dates grey");
    expect(panel.querySelectorAll("[data-canvas-option]").length).toBe(3);
    expect(panel.querySelector("textarea, input, [role='radio'], button[data-canvas-option]")).toBeNull();
    expect(buttons(box()).filter((one) => !/^Round \d$/.test(one ?? ""))).toEqual(["Close", "Hide highlight"]);
    show(2);
    expect(labels(shownPanel())).toEqual([YOU_LABEL, AGENT_LABEL, YOU_LABEL, AGENT_LABEL]);
    expect(shownPanel().textContent).toContain("The status still gets lost at the end of the row");
    expect(shownPanel().textContent).toContain("A colored label, but only for late orders");
  });

  it("finished work waits on the newest round with Dismiss, Approve and Approve & Next, and the reviewer's pick as their answer", () => {
    render(toApprove());
    expect(selected()).toBe("Round 3");
    const panel = shownPanel();
    expect(labels(panel)).toEqual([YOU_LABEL, AGENT_LABEL, YOU_LABEL, AGENT_LABEL]);
    expect(panel.querySelector("[data-canvas-reply-words]")?.textContent).toContain("Outlined in red");
    expect(buttons(panel)).toEqual(["Hide highlight", "Dismiss", "Approve", "Approve & Next"]);
    show(2);
    expect(buttons(box()).filter((one) => !/^Round \d$/.test(one ?? ""))).toEqual(["Close", "Hide highlight"]);
  });

  it("only the two labels, and no rule or border between pieces, on any tab", () => {
    render(toApprove());
    for (const n of [1, 2, 3]) {
      show(n);
      expect(new Set(labels(box()))).toEqual(new Set([YOU_LABEL, AGENT_LABEL]));
      for (const old of ["Your comment", "Question", "Your answer", "Answer", "Dismissed", "Your note on it"]) expect(labels(box())).not.toContain(old);
      expect(lines()).toEqual([]);
    }
  });

  it("nothing in the box folds or expands", () => {
    for (const one of [asking(), toApprove(), base({ answer: { text: "Bold now", at: at(6), options: ["Keep", "Undo"], reply: { option: null, text: "Keep it", at: at(6, 11) } }, question: QUESTION, askedFor: at(5) })]) {
      render(one);
      for (const n of [1, 2, 3]) {
        if (box().querySelector(`[data-canvas-round-tab="${n}"]`)) show(n);
        expect(box().querySelector("[aria-expanded], [data-canvas-round-toggle]")).toBeNull();
      }
    }
  });

  it("the arrow keys, Home and End move between tabs and show the round", () => {
    render(asking());
    const key = (name: string) => act(() => void (document.activeElement as HTMLElement).dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true })));
    act(() => tabs()[2].focus());
    key("ArrowLeft");
    expect(selected()).toBe("Round 2");
    expect(document.activeElement?.textContent).toBe("Round 2");
    expect(shownPanel().getAttribute("data-canvas-round")).toBe("2");
    key("Home");
    expect(selected()).toBe("Round 1");
    key("ArrowLeft");
    expect(selected()).toBe("Round 3");
    key("ArrowRight");
    expect(selected()).toBe("Round 1");
    key("End");
    expect(selected()).toBe("Round 3");
    /* Only the shown tab is in the Tab order; the read-only round itself takes the focus after it. */
    expect(tabs().map((one) => one.tabIndex)).toEqual([-1, -1, 0]);
    show(1);
    expect(shownPanel().tabIndex).toBe(0);
  });

  it("opens on the newest round again each time it opens", () => {
    const one = asking();
    render(one);
    show(1);
    expect(selected()).toBe("Round 1");
    render(one, null);
    render(one);
    expect(selected()).toBe("Round 3");
  });

  it("words typed as an answer stay through a trip to another tab", () => {
    render(asking());
    const field = () => box().querySelector<HTMLTextAreaElement>("[data-canvas-reply-field]")!;
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
    act(() => {
      setter.call(field(), "Outlined, please");
      field().dispatchEvent(new Event("input", { bubbles: true }));
    });
    show(1);
    show(3);
    expect(field().value).toBe("Outlined, please");
  });

  it("six rounds give six tabs, the newest selected", () => {
    const history = Array.from({ length: 5 }, (_, n) => ({ note: `Round ${n + 1} words`, at: at(n + 2), answer: `Done ${n + 1}` }));
    render(base({ history, note: "Still a little tight", consumedAt: at(9), answer: { text: "More room now", at: at(9) } }));
    expect(tabs().length).toBe(6);
    expect(selected()).toBe("Round 6");
  });
});

/**
 * An opened box that needs the view moved to be whole asks for that move once: the observer's first report of the box's size,
 * which comes while the view still glides, places nothing again, and a later placing counts the part of the move not yet
 * travelled. So the box ends wholly inside the room between the bars and the review row.
 */
describe("an opened box lands whole, moving the view once", () => {
  let host: HTMLDivElement;
  let root: Root;
  /* The frame's picture at 100..900 on screen; the free room 60..840, so the box is kept within 84..816. */
  const AREA = { top: 100, height: 800 };
  const FREE = { top: 60, bottom: 840, left: 0, right: 1000 };
  let boxH = 500;
  let layerTop = AREA.top;
  const observers: Array<() => void> = [];
  beforeEach(() => {
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    observers.length = 0;
    boxH = 500;
    layerTop = AREA.top;
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(private callback: ResizeObserverCallback) {
          observers.push(() => this.callback([], this as unknown as ResizeObserver));
        }
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    vi.spyOn(HTMLElement.prototype, "offsetParent", "get").mockImplementation(function (this: HTMLElement) {
      return this.parentElement;
    });
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(() => AREA.height);
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      if (this.hasAttribute("data-canvas-pin-open")) return { top: 0, bottom: boxH, left: 0, right: 468, width: 468, height: boxH, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
      return { top: layerTop, bottom: layerTop + AREA.height, left: 0, right: 1000, width: 1000, height: AREA.height, x: 0, y: layerTop, toJSON: () => ({}) } as DOMRect;
    });
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  const render = (panBy: (dx: number, dy: number) => void) =>
    act(() =>
      root.render(
        createElement(
          NoteBoxContext.Provider,
          {
            value: {
              canvas: "orders",
              mapped: false,
              sendReply: vi.fn(async () => ({ ok: true, status: 200, listening: true, error: null })),
              loadReplies: vi.fn(async () => []),
              undoApprove: vi.fn(),
              freeArea: () => FREE,
              panBy,
            },
          },
          createElement(CommentLayer, {
            w: 1000,
            h: 800,
            picture: null,
            target: { screenId: "orders", groupId: "f" },
            pins: [{ comment: asking(), n: 7 }],
            nextNumber: 8,
            commenting: false,
            onSave: async () => {},
            onDeletePin: () => {},
            onEditPin: async () => {},
            onFeedback: async () => {},
            openPin: "c7",
            onOpenPin: () => {},
          }),
        ),
      ),
    );

  it("asks for the move once, and the box then ends inside the room", () => {
    const panBy = vi.fn();
    render(panBy);
    /* The observer's first report, the view not moved yet. */
    act(() => observers.forEach((fire) => fire()));
    act(() => observers.forEach((fire) => fire()));
    const moved = panBy.mock.calls.reduce((sum, [, dy]) => sum + dy, 0);
    expect(panBy).toHaveBeenCalledTimes(1);
    /* Hung under its area: the area's top at 180, the box's top 12 below the drop (340), so 352..852 before the move. */
    expect(352 + boxH + moved).toBeLessThanOrEqual(FREE.bottom - 24 + 0.5);
    expect(352 + moved).toBeGreaterThanOrEqual(FREE.top + 24 - 0.5);
  });

  it("a round of another height shown mid-glide counts the move not yet travelled", () => {
    const panBy = vi.fn();
    render(panBy);
    expect(panBy).toHaveBeenCalledTimes(1);
    /* Half the move travelled, then a taller round is shown. */
    const first = panBy.mock.calls[0][1] as number;
    layerTop = AREA.top + first / 2;
    boxH = 560;
    act(() => observers.forEach((fire) => fire()));
    const moved = panBy.mock.calls.reduce((sum, [, dy]) => sum + dy, 0);
    /* Read where it stood mid-glide, the box would be carried 18 pixels further, short of the room's bottom margin. */
    expect(352 + boxH + moved).toBeCloseTo(FREE.bottom - 24, 1);
    expect(352 + moved).toBeGreaterThanOrEqual(FREE.top + 24 - 0.5);
  });
});
