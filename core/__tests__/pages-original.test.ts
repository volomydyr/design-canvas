import { describe, expect, it } from "vitest";

import { layoutExplorations } from "../graph-layout";
import type { CanvasDeclaration } from "../types";

/**
 * A pages exploration walks several pages, so each frame names its own original (`redesigns`) or none: it needs no
 * exploration-wide `original`. An exploration of options still does.
 */
const declaration = (pages: boolean) =>
  ({
    title: "Tasks",
    note: "Tasks",
    viewport: { w: 1440, h: 900 },
    frameScale: 1,
    flows: [{ id: "before", title: "Before", reference: true, edges: [], screens: [{ id: "list-before", label: "List", route: "/tasks", note: "n" }] }],
    explorations: [
      {
        id: "restyle",
        surface: "Tasks",
        title: "Restyle",
        note: "n",
        ...(pages ? { pages: true } : {}),
        screens: [
          { id: "list", label: "List", route: "/tasks", note: "n", redesigns: "list-before" },
          { id: "detail", label: "Detail", route: "/tasks/7", note: "n", redesigns: null },
        ],
      },
    ],
  }) as unknown as CanvasDeclaration;

describe("the original of a pages exploration", () => {
  it("is named per frame, with no exploration-wide original", () => {
    expect(layoutExplorations(declaration(true)).problems.filter((one) => /no original/.test(one))).toEqual([]);
  });
  it("is still required of an exploration of options", () => {
    expect(layoutExplorations(declaration(false)).problems.some((one) => /no original/.test(one))).toBe(true);
  });
});
