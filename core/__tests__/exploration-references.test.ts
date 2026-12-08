import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import {
  layoutExplorations,
  REFERENCE_AFTER,
  REFERENCE_GAP,
  REFERENCE_NAME_SIZE,
  REFERENCE_PHONE_NAME_SIZE,
  referenceBlock,
  referenceLabel,
  withoutHeading,
} from "../graph-layout";

/* The test frames are phones, so their references carry a phone frame's title type. */
const REFERENCE_LABEL = referenceLabel(REFERENCE_PHONE_NAME_SIZE);
import type { CanvasDeclaration, CanvasExploration, CanvasReference, CanvasScreen } from "../types";

const ref = (file: string, w = 300, h = 650): CanvasReference => ({ file, w, h, of: `Product, ${file}` });

const frame = (id: string, option: string, page: string, references?: CanvasReference[]): CanvasScreen =>
  ({
    id,
    label: `Option ${option}: ${page}`,
    note: id,
    route: `/${id}`,
    redesigns: null,
    device: "phone",
    byOption: { id: option, label: `Option ${option}` },
    ...(references ? { references } : {}),
  }) as unknown as CanvasScreen;

function declaration(explorations: CanvasExploration[], frameScale = 0.8): CanvasDeclaration {
  return { title: "Test", note: "Test", viewport: { w: 390, h: 844 }, frameScale, flows: [], explorations } as unknown as CanvasDeclaration;
}

const page = (id: string, screens: CanvasScreen[]) => ({ id, surface: id, title: id, note: id, screens }) as unknown as CanvasExploration;

describe("reference pictures above an option's frames", () => {
  it("are drawn at their true size in frame units, side by side, never scaled up", () => {
    const block = referenceBlock({ references: [ref("a", 300, 600), ref("b", 200, 500)], device: "phone" }, 0.8);
    expect(block.tiles.map((tile) => [tile.x, tile.w, tile.h])).toEqual([
      [0, 240, 480],
      [240 + REFERENCE_GAP, 160, 400],
    ]);
    expect(block.w).toBe(240 + REFERENCE_GAP + 160);
    expect(block.h).toBe(REFERENCE_LABEL + 480 + REFERENCE_AFTER);
  });

  it("are never wider than the frame they sit above: a picture kept at a phone's pixel density reads at the option's size", () => {
    /* A 390 point phone frame at 0.8 is 312 wide; a 1179 pixel reference of a phone screen is drawn at that width, not 943. */
    const block = referenceBlock({ references: [ref("dense", 1179, 2676), ref("plain", 299, 678)], device: "phone" }, 0.8, 312);
    expect(block.tiles.map((tile) => [tile.w, tile.h])).toEqual([
      [312, Math.round(2676 * (312 / 1179))],
      [Math.round(299 * 0.8), Math.round(678 * 0.8)],
    ]);
    expect(block.tiles[1].w).toBeLessThan(312);
  });

  it("name each picture in the type of the frame titles beside it", () => {
    expect(referenceBlock({ references: [ref("a")], device: "phone" }, 1).tiles[0].nameSize).toBe(REFERENCE_PHONE_NAME_SIZE);
    expect(referenceBlock({ references: [ref("a")], device: "desktop" }, 1).tiles[0].nameSize).toBe(REFERENCE_NAME_SIZE);
    expect(referenceBlock({ references: [ref("a")] }, 1).tiles[0].y).toBe(referenceLabel(REFERENCE_NAME_SIZE));
    /* The frame titles' own sizes, as canvas-frame.tsx draws them. */
    const frameSource = readFileSync(fileURLToPath(new URL("../canvas-frame.tsx", import.meta.url)), "utf8");
    expect(frameSource).toContain(`const NAME_SIZE = ${REFERENCE_NAME_SIZE};`);
    expect(frameSource).toContain(`const PHONE_NAME_SIZE = ${REFERENCE_PHONE_NAME_SIZE};`);
  });

  it("leave nothing for a frame with none, or a picture with no size", () => {
    expect(referenceBlock({}, 1)).toEqual({ w: 0, h: 0, tiles: [] });
    expect(referenceBlock({ references: [ref("a", 0, 0)] }, 1).tiles).toEqual([]);
  });

  it("stand above each frame's caption, inside the option's section, with the frame moved down by the tallest block", () => {
    const layout = layoutExplorations(
      declaration([
        page("budget", [frame("budget-1", "1", "Budget", [ref("budget/one")]), frame("budget-2", "2", "Budget")]),
        page("spend", [frame("spend-1", "1", "Spending keypad", [ref("spend/one", 300, 700)]), frame("spend-2", "2", "Spending keypad")]),
      ]),
    );
    const [first, second] = layout.groups;
    const budget = first.nodes.find((node) => node.screen.id === "budget-1")!;
    const spend = first.nodes.find((node) => node.screen.id === "spend-1")!;
    /* One line: both frames drop by the taller block, and each picture's top sits under its name at the section's first line. */
    expect(budget.y).toBe(spend.y);
    const blockH = REFERENCE_LABEL + Math.round(700 * 0.8) + REFERENCE_AFTER;
    expect(budget.references?.[0].y).toBe(spend.references?.[0].y);
    const pictureTop = budget.y + budget.references![0].y - REFERENCE_LABEL;
    expect(pictureTop).toBeGreaterThan(first.box.y);
    expect(budget.y - pictureTop).toBeGreaterThanOrEqual(blockH);
    /* The section holds the pictures, and a section with no references keeps today's place for its frames. */
    expect(first.box.y).toBeLessThan(pictureTop);
    const plain = second.nodes.find((node) => node.screen.id === "budget-2")!;
    expect(plain.references).toBeUndefined();
    expect(plain.y - second.box.y).toBeLessThan(budget.y - first.box.y);
  });

  it("widen a column to the pictures when they are wider than the frame", () => {
    const layout = layoutExplorations(
      declaration([
        page("budget", [frame("budget-1", "1", "Budget", [ref("a"), ref("b")]), frame("budget-2", "2", "Budget")]),
        page("spend", [frame("spend-1", "1", "Spending keypad"), frame("spend-2", "2", "Spending keypad")]),
      ]),
    );
    const nodes = layout.groups[0].nodes;
    const budget = nodes.find((node) => node.screen.id === "budget-1")!;
    const spend = nodes.find((node) => node.screen.id === "spend-1")!;
    const right = Math.max(...budget.references!.map((tile) => tile.x + tile.w));
    expect(spend.x).toBeGreaterThan(budget.x + right);
  });

  it("go above an option in a panel of one row too", () => {
    const one = (id: string, references?: CanvasReference[]) =>
      ({ id, label: id, note: id, route: `/${id}`, redesigns: null, ...(references ? { references } : {}) }) as unknown as CanvasScreen;
    const layout = layoutExplorations(declaration([page("panel", [one("a", [ref("x")]), one("b")])], 1));
    const [a, b] = layout.groups[0].nodes;
    expect(a.y).toBe(b.y);
    expect(a.references?.length).toBe(1);
    expect(layout.groups[0].box.y).toBeLessThan(a.y + a.references![0].y - referenceLabel(REFERENCE_NAME_SIZE) + 1);
  });
});

describe("an option's frame names under its section", () => {
  it("never repeat the option the section names", () => {
    const layout = layoutExplorations(
      declaration([
        page("budget", [frame("budget-1", "1", "Budget"), frame("budget-2", "2", "Budget")]),
        page("spend", [frame("spend-1", "1", "Spending keypad"), frame("spend-2", "2", "Spending keypad")]),
      ]),
    );
    const captions = layout.groups.flatMap((group) => group.nodes.map((node) => node.caption ?? node.screen.label));
    expect(captions).toEqual(["Budget", "Spending keypad", "Budget", "Spending keypad"]);
    for (const group of layout.groups) for (const node of group.nodes) expect(group.title).not.toContain(node.caption ?? "\u0000");
  });

  it("keep a name that does not repeat the heading", () => {
    expect(withoutHeading("Budget", "One big number")).toBe("Budget");
    expect(withoutHeading("One big number: Budget", "One big number")).toBe("Budget");
    expect(withoutHeading("Budget: One big number", "One big number")).toBe("Budget");
    expect(withoutHeading("One big number", "One big number")).toBe("One big number");
    expect(withoutHeading("One big numbers: Budget", "One big number")).toBe("One big numbers: Budget");
  });
});
