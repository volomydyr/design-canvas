// @vitest-environment jsdom
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import * as React from "react";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";

import type { FramePin } from "../canvas-comments";
import type { CanvasComment, CanvasDeclaration } from "../types";
import type { SystemManifest } from "../system";

/**
 * Hold to see before on a Design System card, which waits as changed and takes notes as a screen does: the shots route names a
 * card's earlier cells only while the card's cells now are the ones they came before, and serves those cells under that card's
 * earlier signature only; the card offers the action at the end of its name row while the pointer is over it, and held, each
 * cell shows its earlier picture, a cell the card did not have showing the sheet.
 */
(globalThis as { React?: typeof React }).React = React;
const { shotsRoute } = await import("../shots-route");
const { layoutSystem, SYSTEM_METRICS } = await import("../system");
const { SystemWorld } = await import("../system-world");

const roots: string[] = [];
afterAll(() => roots.forEach((one) => rmSync(one, { recursive: true, force: true })));
const Request = class extends globalThis.Request {
  constructor(input: RequestInfo | URL, init: RequestInit = {}) {
    const headers = new Headers(init.headers);
    if (!headers.has("sec-fetch-site")) headers.set("sec-fetch-site", "same-origin");
    super(input, { ...init, headers });
  }
};

const blocks = (cells: Record<string, { w: number; h: number; hash: string }>) => [
  { id: "b", title: "States", rows: [{ id: "r", label: "Default" }, { id: "s", label: "Small" }], columns: [{ id: "c", label: "Default" }], cells },
];
const BUTTON = { id: "button", name: "Button", group: "Buttons", source: "components/ui/button.tsx", blocks: blocks({ "b/r/c": { w: 420, h: 40, hash: "new1" }, "b/s/c": { w: 90, h: 32, hash: "new2" } }) };
/* What the capture keeps (tool/previous-pictures.mjs `cellsSignature` of the set now): computed the same way here. */
const { createHash } = await import("node:crypto");
const signature = (set: typeof BUTTON) =>
  createHash("sha256")
    .update(
      set.blocks
        .flatMap((block) => Object.entries(block.cells).map(([key, cell]) => `${key}:${cell.hash}`))
        .sort()
        .join(";"),
    )
    .digest("hex")
    .slice(0, 16);

function project(current: string) {
  const root = mkdtempSync(path.join(tmpdir(), "system-hold-"));
  roots.push(root);
  const canvasDir = path.join(root, "design-canvas");
  const manifest = { builtAt: "x", sets: [BUTTON] } as unknown as SystemManifest;
  mkdirSync(path.join(canvasDir, "shots", "_system"), { recursive: true });
  writeFileSync(path.join(canvasDir, "shots", "_system", "manifest.json"), JSON.stringify(manifest));
  const kept = path.join(canvasDir, "shots", "_system-previous");
  mkdirSync(path.join(kept, "button"), { recursive: true });
  writeFileSync(path.join(kept, "index.json"), JSON.stringify({ sets: { button: { hash: "old0000000000000", current, cells: ["b/r/c"] } } }));
  writeFileSync(path.join(kept, "button", "b--r--c.png"), Buffer.from("earlier cell"));
  const declaration = { title: "Design System", system: true, flows: [] } as unknown as CanvasDeclaration;
  return shotsRoute({ "design-system": declaration }, { canvasDir: () => canvasDir, hidden: () => false });
}
const get = (route: ReturnType<typeof shotsRoute>, query: string) => route.GET(new Request(`http://localhost/api/design-canvas/shots?canvas=design-system&${query}`));

describe("a Design System card's earlier cells, served", () => {
  it("are named on the manifest only while the card's cells now are the ones they came before", async () => {
    const fresh = (await (await get(project(signature(BUTTON)), "system=1")).json()) as { previous?: Record<string, unknown> };
    expect(fresh.previous).toEqual({ button: { hash: "old0000000000000", cells: ["b/r/c"] } });
    const stale = (await (await get(project("someotherpicture"), "system=1")).json()) as { previous?: unknown };
    expect(stale.previous).toBeUndefined();
  });

  it("serve a cell under the card's earlier signature only, and only a cell the card had", async () => {
    const route = project(signature(BUTTON));
    const ok = await get(route, "system=button&cell=b%2Fr%2Fc&previous=old0000000000000");
    expect(ok.status).toBe(200);
    expect(Buffer.from(await ok.arrayBuffer()).toString()).toBe("earlier cell");
    expect((await get(route, "system=button&cell=b%2Fr%2Fc&previous=other")).status).toBe(404);
    expect((await get(route, "system=button&cell=b%2Fs%2Fc&previous=old0000000000000")).status).toBe(404);
  });
});

describe("hold to see before on a card", () => {
  let host: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });
  const layout = layoutSystem({ builtAt: "x", sets: [BUTTON] } as unknown as SystemManifest);
  const draw = async ({ mark, pins = [], earlier = true, openPin = null }: { mark?: "changed"; pins?: FramePin[]; earlier?: boolean; openPin?: string | null }) => {
    await act(async () =>
      root.render(
        createElement(SystemWorld, {
          layout,
          canvas: "design-system",
          comments: { pinsFor: () => pins, nextNumber: 1, commenting: false, onSave: async () => undefined, onDeletePin: () => undefined, onEditPin: async () => undefined, onFeedback: async () => undefined, openPin, onOpenPin: () => undefined },
          marks: mark ? { button: mark } : {},
          previous: earlier ? { button: { hash: "old0000000000000", cells: ["b/r/c"] } } : {},
        }),
      ),
    );
  };
    const action = () => host.querySelector<HTMLButtonElement>("[data-canvas-hold][data-canvas-hold-shown]");
  const cellSrc = (key: string) => host.querySelector(`[data-canvas-system-cell="button/${key}"]`)!.getAttribute("src")!;
  const fire = (target: EventTarget, type: string) => act(async () => void target.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, button: 0 })));

  it("is the frames' own button in a row under a changed card, at the frame row's gap, from the card's left edge", async () => {
    await draw({ mark: "changed" });
    expect(action()!.textContent).toBe("");
    expect(action()!.getAttribute("aria-label")).toBe("Hold to see it before the last change: Button");
    const card = layout.sections[0].sets[0].card;
    const row = host.querySelector("[data-canvas-system-foot=button]") as HTMLElement;
    expect([row.style.left, row.style.top, row.style.width]).toEqual([`${card.x}px`, `${card.y + card.h + 20}px`, `${card.w}px`]);
    /* The name row is as it always was: the name, and nothing of the action. */
    expect(host.querySelector("[data-canvas-system-title=button]")?.textContent).toBe("Button");
  });

  it("held, each cell shows its earlier picture, and a cell the card did not have shows the sheet; released, the cells now", async () => {
    await draw({ mark: "changed" });
    await fire(action()!, "pointerdown");
    expect(cellSrc("b/r/c")).toBe("/api/design-canvas/shots?canvas=design-system&system=button&cell=b%2Fr%2Fc&previous=old0000000000000");
    expect((host.querySelector('[data-canvas-system-cell="button/b/s/c"]') as HTMLElement).style.visibility).toBe("hidden");
    await fire(window, "pointerup");
    expect(cellSrc("b/r/c")).toContain("&v=new1");
    expect((host.querySelector('[data-canvas-system-cell="button/b/s/c"]') as HTMLElement).style.visibility).toBe("");
  });

  it("is offered on a card with a note to review", async () => {
    const worked = { comment: { id: "c1", screenId: "system:button", region: { xPct: 0, yPct: 0, wPct: 10, hPct: 10 }, note: "Too wide", createdAt: "x", consumedAt: "y" } as CanvasComment, n: 1 };
    await draw({ pins: [worked] });
    expect(action()).not.toBeNull();
  });

  it("keeps its hint closed while held", async () => {
    await draw({ mark: "changed" });
    const button = action()!;
    const hint = () => [...document.body.querySelectorAll("span")].some((one) => one.textContent === "Hold to see it before the last change" && !button.contains(one));
    await fire(button, "pointerover");
    await act(async () => new Promise((resolve) => setTimeout(resolve, 250)));
    expect(hint()).toBe(true);
    await fire(button, "pointerdown");
    await act(async () => new Promise((resolve) => setTimeout(resolve, 250)));
    expect(hint()).toBe(false);
  });

  it("fits under every card: inside the card's width, clear of its neighbour, above the next line and the panel's edge", async () => {
    const many = Array.from({ length: 9 }, (_, i) => ({ ...BUTTON, id: `p${i}`, name: `Part ${i}`, blocks: blocks({ "b/r/c": { w: 40 + i * 90, h: 30 + (i % 3) * 40, hash: `h${i}` } }) }));
    /* Wide enough cards to wrap onto several lines (the line wraps past `rowWidth`). */
    expect(new Set(layoutSystem({ builtAt: "x", sets: many } as unknown as SystemManifest).sections[0].sets.map((one) => one.card.y)).size).toBeGreaterThan(1);
    const laid = layoutSystem({ builtAt: "x", sets: many } as unknown as SystemManifest);
    for (const section of laid.sections)
      for (const one of section.sets) {
        const row = { x: one.card.x, y: one.card.y + one.card.h + 20, w: 52, h: 52 };
        expect(row.x + row.w).toBeLessThanOrEqual(one.card.x + one.card.w);
        /* Under the last line, the row keeps 46 to the panel's edge (cardFoot, 46, plus the panel's pad, 72, less the row, 72). */
        const tallest = Math.max(...section.sets.filter((s) => s.card.y === one.card.y).map((s) => s.card.y + s.card.h));
        const lastLine = !section.sets.some((s) => s.card.y > one.card.y);
        if (lastLine && one.card.y + one.card.h === tallest) expect(section.panel.y + section.panel.h - (row.y + row.h)).toBe(46);
        expect(section.panel.y + section.panel.h - (row.y + row.h)).toBeGreaterThanOrEqual(46);
        /* The next line's names: 142 below the line's tallest card, so at least 70 below any row of the line. */
        for (const other of section.sets)
          if (other.titleBox.y > one.card.y + one.card.h) {
            expect(other.titleBox.y - tallest).toBeGreaterThanOrEqual(142);
            /* Exactly 70 to the next line's names; a line further down is further still. */
            const nextLine = Math.min(...section.sets.filter((s) => s.titleBox.y > one.card.y + one.card.h).map((s) => s.titleBox.y));
            if (one.card.y + one.card.h === tallest && other.titleBox.y === nextLine) expect(other.titleBox.y - (row.y + row.h)).toBe(70);
            else expect(other.titleBox.y - (row.y + row.h)).toBeGreaterThanOrEqual(70);
          }
        for (const other of section.sets) {
          if (other === one) continue;
          const overlaps = (a: { x: number; y: number; w: number; h: number }) => row.x < a.x + a.w && a.x < row.x + row.w && row.y < a.y + a.h && a.y < row.y + row.h;
          expect(overlaps(other.card) || overlaps(other.titleBox)).toBe(false);
        }
      }
  });

  it("is absent with no earlier cells, and on a card neither changed nor carrying a note to review", async () => {

    await draw({ mark: "changed", earlier: false });
    expect(host.querySelector("[data-canvas-hold]")).toBeNull();
    await draw({});
    expect(host.querySelector("[data-canvas-hold]")).toBeNull();
  });
});
