// @vitest-environment jsdom
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { CanvasComment, CanvasDeclaration, CanvasScreen } from "../types";

/**
 * What a note draws on its frame, and the Exploration tab's ground:
 *   - a closed note's outline is 3 world pixels in every tone (the red one with its tint 2 pixels beyond), its pin a 35 pixel disc
 *     with its number at 18 (15 for three digits), inside a 44 pixel press area centered on the disc, a sixth of the disc in from
 *     the outline's corner;
 *   - an open note's outline is one pixel thicker, still at its faded opacity, and its disc one eighth larger with a heavier number,
 *     grown from its own center (a transform, so the press area and the disc's center stay put), both moving with the note box's
 *     motion and not at all with reduced motion;
 *   - Escape closes an open note's box as its X does, one layer at a time: not while typing in a field, not when a hint took the
 *     press, not in comment mode;
 *   - on the Exploration tab the stage takes the section panels' color and the panels take the stage's; the other tabs keep both.
 */
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => undefined }) }));
(globalThis as { React?: typeof React }).React = React;
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { CommentLayer, NoteBoxContext } = await import("../canvas-comments");
const { REVIEW_GREEN } = await import("../canvas-review");
const { CanvasView } = await import("../canvas-view");
const { afterSwitch } = await import("./switch-settles");
const { SECTION_PANEL, STAGE, STAGE_LIFTED } = await import("../canvas-surface");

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
  handedOffAt: "2026-11-02T10:00:00.000Z",
  ...extra,
});
const api = { canvas: "trips", mapped: false, sendReply: async () => ({ ok: true, status: 200, listening: true, error: null }), loadReplies: async () => [], undoApprove: () => {} };

describe("a note's marks on its frame", () => {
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
  const render = (pins: Array<{ comment: CanvasComment; n: number }>, open: string | null, onOpenPin: (id: string | null) => void = () => {}, commenting = false) =>
    act(() =>
      root.render(
        createElement(
          NoteBoxContext.Provider,
          { value: api },
          createElement(CommentLayer, {
            w: 1000,
            h: 800,
            picture: null,
            target: { screenId: "home", groupId: "f" },
            pins,
            nextNumber: pins.length + 1,
            commenting,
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
  const outline = (tone: string, open = false) =>
    [...host.querySelectorAll<HTMLElement>(`[data-canvas-outline-tone="${tone}"]`)].find((one) => one.hasAttribute("data-canvas-outline-current") === open)!;
  const disc = (id: string) => host.querySelector<HTMLElement>(`[data-canvas-pin="${id}"] [data-canvas-pin-disc]`)!;
  const hit = (id: string) => host.querySelector<HTMLElement>(`[data-canvas-pin="${id}"]`)!;

  it("draws closed outlines 3 pixels wide in every tone, and a 35 pixel disc in a 44 pixel press area", () => {
    const red = note("c1");
    const green = note("c2", { consumedAt: "2026-11-03T00:00:00Z", region: { xPct: 50, yPct: 10, wPct: 20, hPct: 20 } });
    const grey = note("c3", { consumedAt: "2026-11-03T00:00:00Z", approvedAt: "2026-11-04T00:00:00Z", region: { xPct: 10, yPct: 60, wPct: 20, hPct: 20 } });
    render([{ comment: red, n: 1 }, { comment: green, n: 12 }, { comment: grey, n: 105 }], null);
    expect(outline("red").style.boxShadow).toMatch(/^0 0 0 3px hsl\(0 84\.2% 60\.2%\), 0 0 0 5px /);
    expect(outline("green").style.boxShadow).toBe(`0 0 0 3px ${REVIEW_GREEN}`);
    expect(outline("grey").style.boxShadow).toMatch(/^0 0 0 3px rgb\(121 124 124\)$/);
    for (const id of ["c1", "c2", "c3"]) {
      expect(disc(id).style.width).toBe("35px");
      expect(disc(id).style.height).toBe("35px");
      expect(hit(id).style.width).toBe("44px");
      /* The disc's center a sixth of the disc in from the outline's corner: the press area's margin is that less half its size. */
      expect(Number.parseFloat(hit(id).style.marginLeft)).toBeCloseTo(35 / 6 - 22, 5);
      expect(Number.parseFloat(hit(id).style.marginTop)).toBeCloseTo(35 / 6 - 22, 5);
      expect(disc(id).className).toContain("font-semibold");
      expect(disc(id).className).not.toContain("scale-[1.125]");
    }
    expect(disc("c1").style.fontSize).toBe("18px");
    expect(disc("c2").style.fontSize).toBe("18px");
    expect(disc("c3").style.fontSize).toBe("15px");
  });

  it("draws the open note's outline and pin as any other, at the same weight, color and size", () => {
    for (const [extra, tone] of [
      [{}, "red"],
      [{ consumedAt: "2026-11-03T00:00:00Z" }, "green"],
      [{ consumedAt: "2026-11-03T00:00:00Z", approvedAt: "2026-11-04T00:00:00Z" }, "grey"],
    ] as const) {
      render([{ comment: note("c1", extra), n: 1 }, { comment: note("c2", { ...extra, region: { xPct: 50, yPct: 50, wPct: 20, hPct: 20 } }), n: 2 }], "c1");
      const open = outline(tone, true);
      expect(open.style.boxShadow).toMatch(/^0 0 0 3px /);
      expect(open.style.opacity).toBe("1");
      expect(open.className).toContain("motion-reduce:transition-none");
      for (const id of ["c1", "c2"]) {
        expect(disc(id).className).not.toContain("scale-[1.125]");
        expect(disc(id).className).toContain("font-semibold");
        expect(disc(id).style.width).toBe("35px");
      }
    }
  });

  it("while a box is open, the other comments of its frame keep their pins and lose their outlines; closed, every outline is back", () => {
    const three = [
      { comment: note("c1"), n: 1 },
      { comment: note("c2", { consumedAt: "2026-11-03T00:00:00Z", region: { xPct: 50, yPct: 10, wPct: 20, hPct: 20 } }), n: 2 },
      { comment: note("c3", { region: { xPct: 10, yPct: 60, wPct: 20, hPct: 20 } }), n: 3 },
    ];
    const shown = () => [...host.querySelectorAll<HTMLElement>("[data-canvas-outline-tone]")].filter((one) => one.style.opacity !== "0");
    render(three, "c2");
    expect(shown().length).toBe(1);
    expect(shown()[0].hasAttribute("data-canvas-outline-current")).toBe(true);
    expect(host.querySelectorAll("[data-canvas-pin]").length).toBe(3);
    const faded = [...host.querySelectorAll<HTMLElement>("[data-canvas-outline-quiet]")];
    expect(faded.length).toBe(2);
    for (const one of faded) {
      expect(one.className).toContain("pointer-events-none");
      expect(one.className).toContain("transition-[box-shadow,opacity]");
      expect(one.className).toContain("motion-reduce:transition-none");
      expect(one.style.transitionDuration).toBe("180ms");
    }
    render(three, null);
    expect(shown().length).toBe(3);
    expect(host.querySelectorAll("[data-canvas-outline-quiet]").length).toBe(0);
  });

  it("cuts an outline that reaches past its picture at the picture's edges; its pin stays outside the cut", () => {
    const wide = note("c1", { region: { xPct: 80, yPct: -10, wPct: 40, hPct: 30 } });
    render([{ comment: wide, n: 1 }], null);
    const ring = outline("red");
    expect(ring.style.left).toBe("80%");
    expect(ring.style.width).toBe("40%");
    const clip = ring.parentElement!;
    expect(clip.hasAttribute("data-canvas-outline-clip")).toBe(true);
    for (const cls of ["absolute", "inset-0", "overflow-hidden", "pointer-events-none"]) expect(clip.className.split(" ")).toContain(cls);
    expect(hit("c1").closest("[data-canvas-outline-clip]")).toBeNull();
  });

  it("shows the grab cursor only on the drag strip: the box itself takes the normal cursor, its fields the text one", () => {
    render([{ comment: note("c1"), n: 1 }], "c1");
    const box = host.querySelector<HTMLElement>("[data-canvas-pin-open]")!;
    expect(box.className.split(" ")).toContain("cursor-default");
    expect(box.className).not.toContain("cursor-grab");
    const strip = box.querySelector<HTMLElement>("[data-canvas-box-drag]")!;
    expect(strip.className.split(" ")).toEqual(expect.arrayContaining(["cursor-grab", "active:cursor-grabbing"]));
    for (const el of box.querySelectorAll<HTMLElement>("*")) if (el !== strip) expect(el.className.toString()).not.toMatch(/cursor-grab/);
  });

  it("closes the open note's box on Escape, one layer at a time", () => {
    const closed: Array<string | null> = [];
    render([{ comment: note("c1"), n: 1 }], "c1", (id) => closed.push(id));
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });
    expect(closed).toEqual([null]);
    /* Taken by a layer above it (an open hint stops the press where the focus is), it closes nothing. */
    const above = document.createElement("span");
    host.append(above);
    above.addEventListener("keydown", (event) => event.stopPropagation());
    act(() => {
      above.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(closed).toEqual([null]);
    /* Typing in a field: Escape is the field's. */
    const field = document.createElement("textarea");
    host.append(field);
    act(() => {
      field.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(closed).toEqual([null]);
    /* In comment mode Escape leaves the mode, so the box stays. */
    render([{ comment: note("c1"), n: 1 }], "c1", (id) => closed.push(id), true);
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });
    expect(closed).toEqual([null]);
  });
});

describe("the Exploration tab's ground", () => {
  const screen = (id: string) => ({ id, label: id, route: `/${id}`, kind: "Pages" }) as CanvasScreen;
  const DECLARATION = {
    title: "Trips",
    note: "n",
    viewport: { w: 1440, h: 900 },
    frameScale: 0.8,
    flows: [{ id: "f", title: "Flow", screens: [screen("list"), screen("detail")], edges: [{ from: "list", to: "detail", label: "Opens a trip" }] }],
    explorations: [{ id: "e", surface: "List", title: "The list", note: "n", round: 1, original: "list", screens: [{ ...screen("cards"), redesigns: "list" }] }],
  } as unknown as CanvasDeclaration;
  const answer = (body: unknown) => new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
  let host: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("/api/design-canvas/comments")) return Promise.resolve(answer({ comments: [], waiting: {}, viewedAt: "2026-01-01T00:00:00.000Z" }));
        return Promise.resolve(new Response("Not found", { status: 404 }));
      }),
    );
    if (!HTMLElement.prototype.setPointerCapture) {
      HTMLElement.prototype.setPointerCapture = () => undefined;
      HTMLElement.prototype.releasePointerCapture = () => undefined;
    }
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  });
  const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
  const settle = async () => {
    for (let i = 0; i < 6; i += 1) await wait(10);
    await afterSwitch(host);
  };
  const tab = async (name: string) => {
    const button = [...host.querySelectorAll("button")].find((one) => one.textContent === name) as HTMLButtonElement;
    await act(async () => button.click());
    await settle();
  };
  const classes = (el: Element | null) => (el?.getAttribute("class") ?? "").split(/\s+/);
  const has = (el: Element | null, list: string) => list.split(" ").every((one) => classes(el).includes(one));

  it("swaps the stage and the section panels on Exploration only", async () => {
    await act(async () => root.render(createElement(CanvasView, { declaration: DECLARATION, canvas: "trips" })));
    await settle();
    for (const [name, explore] of [["Grouped Screens", false], ["Exploration", true], ["User Flows", false]] as const) {
      await tab(name);
      const stage = host.querySelector("[data-canvas-surface]");
      const panels = [...host.querySelectorAll("[data-canvas-section]")];
      expect(panels.length).toBeGreaterThan(0);
      expect(has(stage, explore ? STAGE_LIFTED : STAGE)).toBe(true);
      expect(classes(stage).includes("canvas-explore")).toBe(explore);
      for (const panel of panels) {
        expect(has(panel, explore ? STAGE : SECTION_PANEL)).toBe(true);
        expect(has(panel, SECTION_PANEL)).toBe(!explore);
      }
    }
  });
});
