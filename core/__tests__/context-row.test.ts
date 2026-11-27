import { describe, expect, it } from "vitest";

import { layoutExplorations } from "../graph-layout";
import type { CanvasDeclaration, CanvasScreen } from "../types";

const shot = (id: string, extra: Partial<CanvasScreen> = {}): CanvasScreen =>
  ({ id, label: id, note: id, route: `/${id}`, redesigns: null, ...extra }) as CanvasScreen;

function declaration(screens: CanvasScreen[]): CanvasDeclaration {
  return {
    title: "Test",
    note: "Test",
    viewport: { w: 1440, h: 900 },
    frameScale: 1,
    flows: [],
    explorations: [{ id: "panel", surface: "Panel", title: "Q", note: "N", screens }],
  } as unknown as CanvasDeclaration;
}

/**
 * The real screens around an option of several steps read in flow order: the ones before the option lead its row, every option row
 * starts after them, and the ones after end the first row. None of them is numbered.
 */
describe("real screens around options of several steps", () => {
  const nodes = (screens: CanvasScreen[]) => layoutExplorations(declaration(screens)).groups[0].nodes;

  it("lead and end the first row, and the next option starts under the first option", () => {
    const placed = nodes([
      shot("gate", { context: true }),
      shot("connecting", { context: true }),
      shot("a"),
      shot("a-2", { under: "a" }),
      shot("b"),
      shot("b-2", { under: "b" }),
      shot("done", { context: true }),
    ]);
    const at = Object.fromEntries(placed.map((node) => [node.screen.id, node]));
    const firstRow = ["gate", "connecting", "a", "a-2", "done"];
    for (const id of firstRow) expect(at[id].y).toBe(at.gate.y);
    expect(firstRow.map((id) => at[id].x)).toEqual([...firstRow.map((id) => at[id].x)].sort((p, q) => p - q));
    expect(at.b.y).toBeGreaterThan(at.a.y);
    expect(at.b.x).toBe(at.a.x);
    expect(at["b-2"].x).toBe(at["a-2"].x);
    expect(placed.filter((node) => node.option !== undefined).map((node) => [node.screen.id, node.option])).toEqual([
      ["a", 1],
      ["b", 2],
    ]);
    for (const id of ["gate", "connecting", "done"]) expect(at[id].supporting).toBe(true);
  });

  it("with one option, nothing is numbered and the row reads gate, steps, done", () => {
    const placed = nodes([shot("gate", { context: true }), shot("a"), shot("a-2", { under: "a" }), shot("done", { context: true })]);
    expect(placed.every((node) => node.option === undefined)).toBe(true);
    expect([...placed].sort((p, q) => p.x - q.x).map((node) => node.screen.id)).toEqual(["gate", "a", "a-2", "done"]);
    expect(new Set(placed.map((node) => node.y)).size).toBe(1);
  });
});
