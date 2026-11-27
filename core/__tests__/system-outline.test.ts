// @vitest-environment jsdom
import * as React from "react";
import { act, createElement, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  besideFrame,
  fitBeside,
  fitsBeside,
  layoutFitsBeside,
  layoutSystem,
  systemCellKey,
  type SystemManifestSet,
} from "../system";

/* The core test run compiles JSX to `React.createElement` with nothing configured, so the list's module is loaded once React is
   global. */
(globalThis as { React?: typeof React }).React = React;
const { SystemOutline, filterOutline, FOLDS_KEY } = await import("../system-outline");

/**
 * The Design System's side list: its groups with their counts and its parts, a part pressed fitted into the area right of the
 * list, and hiding the list hands the search back to the zoom bar (the canvas holds whether it shows).
 */
const set = (id: string, group: string, cells = 1, held = false): SystemManifestSet => ({
  id,
  name: id,
  group,
  source: `components/${id}.tsx`,
  /* A held set with no picture left is drawn on its note's saved picture, which the shots route serves beside it. */
  ...(held ? { held, ...(cells === 0 ? { note: { id: "c1", w: 400, h: 200, hash: "n" } } : {}) } : {}),
  blocks: [
    {
      id: "b",
      title: "States",
      rows: [{ id: "r", label: "Default" }],
      columns: [{ id: "c", label: "Default" }],
      cells: cells > 0 ? { [systemCellKey("b", "r", "c")]: { w: 80, h: 32, hash: "x" } } : {},
    },
  ],
});

describe("a part fitted beside the side list", () => {
  const view = { w: 1440, h: 900 };

  it("lands in the middle of the area right of the list, never under it, at a zoom that fits that area", () => {
    /* A part wider than the window less the list: the one that was fitted under the list. */
    const card = { x: 5000, y: 2000, w: 1400, h: 300 };
    const fit = fitBeside(card, view, 300)!;
    expect(fit.zoom).toBeCloseTo((1440 - 300 - 240) / 1400);
    /* Where the surface's `centre` puts the card: the box's centre in the middle of the window. */
    const screenX = (worldX: number) => view.w / 2 + (worldX - (fit.box.x + fit.box.w / 2)) * fit.zoom;
    expect(screenX(card.x)).toBeGreaterThanOrEqual(300);
    expect(screenX(card.x)).toBeCloseTo(300 + 120);
    expect(screenX(card.x + card.w)).toBeCloseTo(1440 - 120);
    expect(fit.box.y).toBe(card.y);
  });

  it("never magnifies a small part, and centres it in the free area", () => {
    const card = { x: 0, y: 0, w: 100, h: 40 };
    const fit = fitBeside(card, view, 300)!;
    expect(fit.zoom).toBe(1);
    const centre = view.w / 2 + (card.x + card.w / 2 - (fit.box.x + fit.box.w / 2)) * fit.zoom;
    expect(centre).toBeCloseTo(300 + (1440 - 300) / 2);
  });

  it("leaves the whole window to the fit when the list takes more than half of it, or is not there", () => {
    expect(fitBeside({ x: 0, y: 0, w: 100, h: 40 }, { w: 390, h: 844 }, 300)).toBeNull();
    expect(fitBeside({ x: 0, y: 0, w: 100, h: 40 }, view, 0)).toBeNull();
    expect(fitsBeside(390, 300)).toBe(false);
    expect(fitsBeside(599, 300)).toBe(false);
    expect(fitsBeside(600, 300)).toBe(true);
  });
});

describe("the whole layout fitted beside the side list (the opening fit and Fit Everything)", () => {
  /* The surface's `frame`: its 120px margin, never magnified, the box's centre in the middle of the window. */
  const frame = (box: { x: number; y: number; w: number; h: number }, view: { w: number; h: number }) => {
    const zoom = Math.max(0.04, Math.min((view.w - 240) / box.w, (view.h - 240) / box.h, 1));
    return { zoom, screenX: (worldX: number) => view.w / 2 + (worldX - (box.x + box.w / 2)) * zoom };
  };
  const system = { x: -72, y: -72, w: 6000, h: 3600 };

  it("lands the layout's left edge right of the list's real 300px at every desktop and laptop width, where 25 percent did not", () => {
    for (const view of [
      { w: 1440, h: 900 },
      { w: 1280, h: 800 },
      { w: 1024, h: 768 },
      { w: 800, h: 900 },
    ]) {
      const { screenX, zoom } = frame(besideFrame(system, view, 300), view);
      expect(screenX(system.x)).toBeGreaterThanOrEqual(300 + 120 - 0.5);
      expect(screenX(system.x + system.w)).toBeLessThanOrEqual(view.w - 120 + 0.5);
      expect(zoom).toBeCloseTo(fitBeside(system, view, 300)!.zoom);
    }
  });

  it("is the layout itself where nothing fits beside the list", () => {
    expect(besideFrame(system, { w: 390, h: 844 }, 300)).toEqual(system);
  });

  it("is never under the list: where the smallest zoom leaves the layout wider than the area right of it, the list starts hidden", () => {
    /* A layout as wide as a 43-part system: 436px on screen at the surface's smallest zoom, 0.04. */
    const wide = { x: -72, y: -72, w: 10900, h: 5200 };
    const fits = (w: number) => layoutFitsBeside(wide, { w, h: 900 }, 300);
    expect([390, 599, 600, 640, 700, 735].map(fits)).toEqual([false, false, false, false, false, false]);
    expect([736, 740, 800, 1024, 1440].map(fits)).toEqual([true, true, true, true, true]);
    /* Wherever it fits, the opening fit lands the whole layout between the list and the window's right edge. */
    for (const w of [740, 800, 1024, 1280, 1440]) {
      const view = { w, h: 900 };
      const { screenX } = frame(besideFrame(wide, view, 300), view);
      expect(screenX(wide.x)).toBeGreaterThanOrEqual(300 - 0.5);
      expect(screenX(wide.x + wide.w)).toBeLessThanOrEqual(w + 0.5);
    }
    /* The smaller layout above fits at every width where a part does. */
    expect([600, 640, 700, 800].every((w) => layoutFitsBeside(system, { w, h: 900 }, 300))).toBe(true);
  });
});

describe("a part's failed cells", () => {
  const block = (cells: string[]) => ({
    id: "b",
    title: "States",
    rows: [
      { id: "r1", label: "One" },
      { id: "r2", label: "Two" },
    ],
    columns: [
      { id: "c1", label: "Rest" },
      { id: "c2", label: "Hover" },
    ],
    cells: Object.fromEntries(cells.map((key) => [key, { w: 80, h: 32, hash: "x" }])),
  });
  const k = (row: string, column: string) => systemCellKey("b", row, column);

  it("are left out, never drawn as an empty spot, and a row or column with no picture left is not drawn", () => {
    const layout = layoutSystem({
      builtAt: "x",
      sets: [
        {
          id: "chip",
          name: "Chip",
          group: "Badges",
          source: "components/chip.tsx",
          failed: [
            { key: k("r1", "c2"), why: "drew nothing" },
            { key: k("r2", "c1"), why: "drew nothing" },
            { key: k("r2", "c2"), why: "drew nothing" },
          ],
          blocks: [block([k("r1", "c1")])],
        },
      ],
    });
    const laid = layout.sections[0].sets[0].blocks[0];
    expect(laid.cells.map((one) => one.key)).toEqual([k("r1", "c1")]);
    expect(laid.nones).toEqual([]);
    expect(laid.rows.map((one) => one.text)).toEqual(["One"]);
    expect(laid.columns.map((one) => one.text)).toEqual(["Rest"]);
  });

  it("say None for a combination the part does not have", () => {
    const layout = layoutSystem({
      builtAt: "x",
      sets: [{ id: "chip", name: "Chip", group: "Badges", source: "components/chip.tsx", blocks: [block([k("r1", "c1"), k("r1", "c2"), k("r2", "c1")])] }],
    });
    expect(layout.sections[0].sets[0].blocks[0].nones).toEqual([]);
  });

  it("a part with no cell left is not drawn", () => {
    const layout = layoutSystem({
      builtAt: "x",
      sets: [
        { id: "chip", name: "Chip", group: "Badges", source: "c.tsx", failed: [{ key: k("r1", "c1"), why: "x" }], blocks: [block([])] },
        set("button", "Buttons"),
      ],
    });
    expect(layout.sections.flatMap((section) => section.sets.map((one) => one.id))).toEqual(["button"]);
  });
});

describe("a held set with no picture left", () => {
  it("is drawn on its note's saved picture, at the card's size, never as an empty card", () => {
    const layout = layoutSystem({ builtAt: "x", sets: [set("dialog", "Dialogs and sheets", 0, true)] });
    const laid = layout.sections[0].sets[0];
    expect(laid.note).toEqual({ id: "c1", w: 400, h: 200, hash: "n" });
    expect(laid.blocks).toEqual([]);
    expect({ w: laid.card.w, h: laid.card.h }).toEqual({ w: 200, h: 100 });
  });

  it("is not drawn when no note picture came with it", () => {
    const bare = { ...set("dialog", "Dialogs and sheets", 0, true), note: undefined };
    expect(layoutSystem({ builtAt: "x", sets: [bare] }).sections).toEqual([]);
  });
});

describe("the side list", () => {
  let host: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    window.localStorage.clear();
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  const layout = layoutSystem({
    builtAt: "x",
    sets: [set("button", "Buttons"), set("icon-button", "Buttons"), set("input", "Fields", 0), set("dialog", "Dialogs and sheets", 0, true), set("tile", "Other")],
  });

  const parts = () => [...host.querySelectorAll("[data-canvas-outline-part]")].map((one) => one.getAttribute("data-canvas-outline-part"));
  const press = (selector: string) => act(() => (host.querySelector(selector) as HTMLButtonElement).click());
  const unfoldButtons = () => press('[data-canvas-outline-group="Buttons"]');

  /* The canvas's side: whether the list shows, and the zoom bar's search, there only while the list is hidden. */
  function Canvas({ pressed }: { pressed: string[] }) {
    const [shown, setShown] = useState(true);
    return createElement(
      "div",
      null,
      createElement(SystemOutline, {
        layout,
        onPart: (id: string) => pressed.push(id),
        shown,
        onShown: setShown,
      }),
      shown ? null : createElement("div", { "data-zoombar-search": "" }),
    );
  }

  it("lists each group with its count, a group of one part as that part alone, leaves out a part that drew nothing, and keeps one a note holds", () => {
    act(() => root.render(createElement(Canvas, { pressed: [] })));
    const groups = [...host.querySelectorAll("[data-canvas-outline-group]")].map((one) => one.textContent);
    /* One part is not a group: the dialog and the tile stand alone, with no header and no count. */
    expect(groups).toEqual(["Buttons2"]);
    unfoldButtons();
    expect(parts()).toEqual(["button", "icon-button", "dialog", "tile"]);
    expect(host.querySelector('[data-canvas-outline-part="input"]')).toBeNull();
  });

  it("hands a pressed part to the canvas, and hiding the list puts the search back in the zoom bar", () => {
    const pressed: string[] = [];
    act(() => root.render(createElement(Canvas, { pressed })));
    unfoldButtons();
    act(() => (host.querySelector('[data-canvas-outline-part="icon-button"]') as HTMLButtonElement).click());
    expect(pressed).toEqual(["icon-button"]);
    expect(host.querySelector("[data-canvas-outline-search]")).not.toBeNull();
    expect(host.querySelector("[data-zoombar-search]")).toBeNull();
    act(() => (host.querySelector("[data-canvas-outline-hide]") as HTMLButtonElement).click());
    /* It fades out as the canvas list does, so for a moment it is still there, closing. */
    expect(host.querySelector('[data-canvas-outline][data-open="true"]')).toBeNull();
    expect(host.querySelector("[data-zoombar-search]")).not.toBeNull();
    act(() => (host.querySelector("[data-canvas-outline-show]") as HTMLButtonElement).click());
    expect(host.querySelector("[data-canvas-outline-search]")).not.toBeNull();
    expect(host.querySelector("[data-zoombar-search]")).toBeNull();
  });

  it("typing filters the list: matching parts only, each group counting its matches; nothing matching says so", () => {
    const groups = () => [...host.querySelectorAll("[data-canvas-outline-group]")].map((one) => one.textContent);
    expect(filterOutline(layout, "  ICON  ").flatMap((section) => section.sets.map((set) => set.id))).toEqual(["icon-button"]);
    expect(filterOutline(layout, "").length).toBe(3);
    act(() => root.render(createElement(Canvas, { pressed: [] })));
    const field = host.querySelector("[data-canvas-outline-search]") as HTMLInputElement;
    const type = (text: string) =>
      act(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, text);
        field.dispatchEvent(new Event("input", { bubbles: true }));
      });
    type("button");
    expect(parts()).toEqual(["button", "icon-button"]);
    expect(groups()).toEqual(["Buttons2"]);
    type("zzz");
    expect(parts()).toEqual([]);
    expect(host.querySelector("[data-canvas-outline-empty]")).not.toBeNull();
  });

  it("Enter in the field opens the first match, Enter with no match does nothing, and Escape clears the field", () => {
    const pressed: string[] = [];
    act(() => root.render(createElement(Canvas, { pressed })));
    const field = host.querySelector("[data-canvas-outline-search]") as HTMLInputElement;
    const type = (text: string) =>
      act(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, text);
        field.dispatchEvent(new Event("input", { bubbles: true }));
      });
    const key = (name: string) => act(() => void field.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true })));
    type("butt");
    key("Enter");
    expect(pressed).toEqual(["button"]);
    type("zzz");
    key("Enter");
    expect(pressed).toEqual(["button"]);
    key("Escape");
    expect(field.value).toBe("");
    /* Cleared, the list is folded as it was before the search. */
    expect(parts()).toEqual(["dialog", "tile"]);
  });

  /* A layout with both parts of the document, so Foundations and Components are named. */
  const both = layoutSystem({
    builtAt: "x",
    sets: [
      set("colors", "Colors"),
      set("type", "Colors"),
      set("button", "Buttons"),
      set("icon-button", "Buttons"),
      set("tile", "Other"),
    ],
  });
  const renderBoth = (focused: string | null = null) =>
    act(() => root.render(createElement(SystemOutline, { layout: both, onPart: () => undefined, shown: true, onShown: () => undefined, focused })));
  const expanded = (selector: string) => host.querySelector(selector)!.getAttribute("aria-expanded");

  it("starts with Foundations and Components open and every group folded, showing its count", () => {
    renderBoth();
    const titles = [...host.querySelectorAll("[data-canvas-outline-band-title]")];
    expect(titles.map((one) => one.textContent)).toEqual(["Foundations", "Components"]);
    expect(titles.map((one) => one.tagName + one.getAttribute("aria-expanded"))).toEqual(["BUTTONtrue", "BUTTONtrue"]);
    expect([...host.querySelectorAll("[data-canvas-outline-group]")].map((one) => one.textContent + one.getAttribute("aria-expanded"))).toEqual([
      "Colors2false",
      "Buttons2false",
    ]);
    expect(parts()).toEqual(["tile"]);
  });

  it("a group and a part of the document fold and unfold by pressing their row, and the folds are kept in this browser", () => {
    renderBoth();
    unfoldButtons();
    expect(expanded('[data-canvas-outline-group="Buttons"]')).toBe("true");
    expect(parts()).toEqual(["button", "icon-button", "tile"]);
    expect(JSON.parse(window.localStorage.getItem(FOLDS_KEY)!)).toEqual({ Buttons: false });
    unfoldButtons();
    expect(expanded('[data-canvas-outline-group="Buttons"]')).toBe("false");
    expect(parts()).toEqual(["tile"]);
    press('[data-canvas-outline-band="components"] [data-canvas-outline-band-title]');
    expect(expanded('[data-canvas-outline-band="components"] [data-canvas-outline-band-title]')).toBe("false");
    expect(host.querySelector('[data-canvas-outline-group="Buttons"]')).toBeNull();
    expect(parts()).toEqual([]);
    /* A new list in the same browser opens as it was left. */
    act(() => root.unmount());
    root = createRoot(host);
    renderBoth();
    expect(host.querySelector('[data-canvas-outline-group="Buttons"]')).toBeNull();
    expect(expanded('[data-canvas-outline-band="foundations"] [data-canvas-outline-band-title]')).toBe("true");
  });

  it("searching finds a part inside a folded group and shows it, and clearing the field folds it again", () => {
    renderBoth();
    press('[data-canvas-outline-band="components"] [data-canvas-outline-band-title]');
    const field = host.querySelector("[data-canvas-outline-search]") as HTMLInputElement;
    const type = (text: string) =>
      act(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, text);
        field.dispatchEvent(new Event("input", { bubbles: true }));
      });
    type("icon");
    expect(parts()).toEqual(["icon-button"]);
    expect(expanded('[data-canvas-outline-group="Buttons"]')).toBe("true");
    type("");
    expect(host.querySelector('[data-canvas-outline-group="Buttons"]')).toBeNull();
  });

  it("opens the group of the part the canvas is focused on", () => {
    renderBoth("icon-button");
    expect(expanded('[data-canvas-outline-group="Buttons"]')).toBe("true");
    expect(expanded('[data-canvas-outline-group="Colors"]')).toBe("false");
    expect(parts()).toContain("icon-button");
  });

  it("works with storage blocked or holding something else", () => {
    window.localStorage.setItem(FOLDS_KEY, "not json");
    renderBoth();
    expect(expanded('[data-canvas-outline-group="Buttons"]')).toBe("false");
    unfoldButtons();
    expect(parts()).toContain("button");
  });

  it("ends above the review row while the row shows", () => {
    const list = (aboveRow: boolean) => {
      act(() => root.render(createElement(SystemOutline, { layout, onPart: () => undefined, shown: true, onShown: () => undefined, aboveRow })));
      return host.querySelector("[data-canvas-outline]")!.className;
    };
    expect(list(false)).toContain("max-h-[calc(100vh-108px)]");
    expect(list(true)).toContain("max-h-[calc(100vh-168px)]");
    expect(list(true)).not.toContain("max-h-[calc(100vh-108px)]");
  });
});
