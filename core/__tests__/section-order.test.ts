import { describe, expect, it } from "vitest";

import { BOUNDARY_SIZE, layoutFlows, layoutKinds } from "../graph-layout";
import type { CanvasDeclaration, CanvasScreen } from "../types";

/**
 * Grouped Screens inside a section: the frames in the order the declaration ranks them (`stateRank`: the surface at rest, then
 * its variations, then messages and errors), whatever order the flows list them in; a section that ranks nothing keeps its
 * declared order. A section whose screen leads to another canvas ends on the same boundary card its journey ends on in User
 * Flows, once per section and canvas.
 */
const frame = (id: string, kind: string, stateRank?: number): CanvasScreen => ({
  id,
  label: id,
  note: "n",
  route: `/${id}`,
  kind,
  ...(typeof stateRank === "number" ? { stateRank } : {}),
});
const card = (id: string, slug: string): CanvasScreen => ({
  id,
  label: "History",
  note: "Carries on in the History canvas",
  explain: "This step carries on in the History canvas",
  explainKind: `canvas:${slug}`,
});
const declared = (flows: CanvasDeclaration["flows"]): CanvasDeclaration => ({ title: "Budget", note: "n", viewport: { w: 1440, h: 900 }, frameScale: 0.5, flows });
const sections = (declaration: CanvasDeclaration) =>
  Object.fromEntries(layoutKinds(declaration).groups.map((group) => [group.title, group.nodes.map((node) => node.screen.id)]));

describe("a section's order in Grouped Screens", () => {
  it("follows the declared rank, not the order the journeys meet the frames in", () => {
    /* A journey meets the error first and the surface at rest last. */
    const declaration = declared([
      {
        id: "spend",
        title: "Spend",
        note: "n",
        screens: [frame("error", "Groceries", 3), frame("saved", "Groceries", 2), frame("typed", "Groceries", 1), frame("rest", "Groceries", 0)],
        edges: [],
      },
    ]);
    expect(sections(declaration).Groceries).toEqual(["rest", "typed", "saved", "error"]);
  });

  it("ranks across flows: a section's frames gathered from several journeys come out in one order", () => {
    const declaration = declared([
      { id: "a", title: "A", note: "n", screens: [frame("typed", "Groceries", 1), frame("page", "Budget", 0)], edges: [] },
      { id: "b", title: "B", note: "n", screens: [frame("error", "Groceries", 2), frame("rest", "Groceries", 0)], edges: [] },
    ]);
    expect(sections(declaration).Groceries).toEqual(["rest", "typed", "error"]);
  });

  it("keeps the declared order where nothing is ranked, and ties in their declared order", () => {
    const plain = declared([{ id: "a", title: "A", note: "n", screens: [frame("c", "Groceries"), frame("a", "Groceries"), frame("b", "Groceries")], edges: [] }]);
    expect(sections(plain).Groceries).toEqual(["c", "a", "b"]);
    const tied = declared([{ id: "a", title: "A", note: "n", screens: [frame("c", "Groceries", 1), frame("a", "Groceries", 0), frame("b", "Groceries", 1)], edges: [] }]);
    expect(sections(tied).Groceries).toEqual(["a", "c", "b"]);
  });
});

describe("a section that leads to another canvas", () => {
  const declaration = declared([
    {
      id: "budget",
      title: "Budget",
      note: "n",
      screens: [frame("budget", "Budget", 0), frame("groceries", "Groceries", 0), frame("groceries-typed", "Groceries", 1), card("budget-to-history", "history")],
      edges: [
        { from: "budget", to: "groceries", label: "Presses Groceries" },
        { from: "groceries", to: "groceries-typed", label: "Types 1" },
        { from: "groceries", to: "budget-to-history", label: "Presses History" },
        { from: "groceries-typed", to: "budget-to-history", label: "Presses History" },
      ],
    },
    {
      id: "rent",
      title: "Rent",
      note: "n",
      screens: [frame("rent", "Groceries", 2), card("rent-to-history", "history"), card("rent-to-trends", "trends")],
      edges: [
        { from: "rent", to: "rent-to-history", label: "Presses History" },
        { from: "rent-to-trends", to: "rent", label: "Presses Rent" },
      ],
    },
  ]);

  it("ends on the boundary card of each canvas it leads to, once, after its own frames", () => {
    const layout = layoutKinds(declaration);
    expect(sections(declaration)).toEqual({ Budget: ["budget"], Groceries: ["groceries", "groceries-typed", "rent", "budget-to-history"] });
    /* A card a journey comes in from (Trends leads into Rent) is no way out of the section. */
    const groceries = layout.groups.find((group) => group.title === "Groceries");
    const last = groceries?.nodes.at(-1);
    expect(last?.explain).toBe(true);
    expect(last && { w: last.w, h: last.h }).toEqual(BOUNDARY_SIZE);
    const before = groceries?.nodes.at(-2);
    expect(last?.x ?? 0).toBeGreaterThan((before?.x ?? 0) + (before?.w ?? 0));
  });

  it("draws the very card the flow draws, so it looks and opens the same", () => {
    const inFlows = layoutFlows(declaration).groups.flatMap((group) => group.nodes).find((node) => node.screen.id === "budget-to-history");
    const inGroups = layoutKinds(declaration).groups.flatMap((group) => group.nodes).find((node) => node.screen.id === "budget-to-history");
    expect(inGroups?.screen).toBe(inFlows?.screen);
    expect(inGroups?.screen.explainKind).toBe("canvas:history");
  });

  it("leaves other explanation panels out of Grouped Screens", () => {
    const outside = declared([
      {
        id: "book",
        title: "Book",
        note: "n",
        screens: [frame("trip", "Trips"), { id: "hosted", label: "Hosted page", note: "n", explain: "Booked on the provider's page" }],
        edges: [{ from: "trip", to: "hosted", label: "Presses Book" }],
      },
    ]);
    expect(sections(outside)).toEqual({ Trips: ["trip"] });
  });
});
