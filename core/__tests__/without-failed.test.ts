import { describe, expect, it } from "vitest";

import { withoutFailed } from "../frame-status";
import type { CanvasDeclaration, CanvasShot } from "../types";

const shot = (id: string, met = true, extra: Partial<CanvasShot> = {}): CanvasShot =>
  ({ screenId: id, file: `${id}.webp`, w: 100, h: 100, claims: [{ claim: "Tasks", met }], stable: true, ...extra }) as unknown as CanvasShot;

const declaration = {
  title: "T",
  note: "N",
  viewport: { w: 1440, h: 900 },
  frameScale: 1,
  flows: [
    {
      id: "f",
      title: "Flow",
      screens: [
        { id: "home", label: "Home", route: "/" },
        { id: "broken", label: "Broken", route: "/x" },
        { id: "list", label: "List", route: "/list" },
      ],
      edges: [
        { from: "home", to: "broken", label: "Opens" },
        { from: "home", to: "list", label: "Opens" },
      ],
    },
  ],
  explorations: [
    {
      id: "q",
      surface: "Tasks",
      title: "Where?",
      note: "N",
      screens: [
        { id: "q-1", label: "One", route: "/a", redesigns: null },
        { id: "q-1-saving", label: "Saving", route: "/a", under: "q-1", redesigns: null },
        { id: "q-2", label: "Two", route: "/b", redesigns: null },
      ],
    },
  ],
} as unknown as CanvasDeclaration;

/** A frame whose capture failed is never shown: it leaves the canvas with its steps and edges until a capture passes. */
describe("the canvas without failed frames", () => {
  it("leaves out a frame that does not prove its words, its edges, and an option's steps under it", () => {
    const shots = { home: shot("home"), broken: shot("broken", false), list: shot("list"), "q-1": shot("q-1", false), "q-1-saving": shot("q-1-saving"), "q-2": shot("q-2") };
    const shown = withoutFailed(declaration, shots);
    expect(shown.flows[0].screens.map((one) => one.id)).toEqual(["home", "list"]);
    expect(shown.flows[0].edges.map((one) => one.to)).toEqual(["list"]);
    expect(shown.explorations?.[0].screens.map((one) => one.id)).toEqual(["q-2"]);
  });

  it("keeps a frame that never held still only when it is declared to move", () => {
    const moving = { ...declaration, flows: [{ ...declaration.flows[0], screens: [{ id: "home", label: "Home", route: "/", animated: true }, { id: "list", label: "List", route: "/list" }], edges: [] }] } as unknown as CanvasDeclaration;
    const shots = { home: shot("home", true, { stable: false }), list: shot("list", true, { stable: false }) };
    expect(withoutFailed(moving, shots).flows[0].screens.map((one) => one.id)).toEqual(["home"]);
  });
});
