import { describe, expect, it } from "vitest";

import { layoutKinds } from "../graph-layout";
import type { CanvasDeclaration, CanvasScreen } from "../types";

/**
 * Inside a section, the versions of one state (the same state on another device or fold) sit next to each other in one fixed
 * order, the device switch's: desktop, tablet, phone, and on a phone the regular phone, then folded, then unfolded. The states
 * keep their declared order (a state takes the place of its first declared version), and a frame that is no state's version
 * stays where it was declared. Versions are what the frames declare: a `twin`, the same id but for its device or fold ending,
 * the same name but for its fold ending on the same page path and pin, or the same page and pin reached by the same steps.
 */
type Slot = "r" | "f" | "u";
const FOLD = { r: undefined, f: "folded", u: "unfolded" } as const;
/** One state's version: the explorer's unfolded frame, its mapped folded copy, a hand-declared regular phone frame. */
const version = (state: "a" | "b" | "c", slot: Slot): CanvasScreen => ({
  id: slot === "u" ? `item-${state}` : slot === "f" ? `item-${state}-folded` : `phone-item-${state}`,
  label: `Item, ${state.toUpperCase()}${slot === "f" ? ", folded" : slot === "u" ? ", unfolded" : ""}`,
  note: "n",
  route: slot === "f" ? `/items/7?part=${state}` : "/items/7",
  ...(state === "a" ? {} : { state }),
  kind: "Item Details",
  device: "phone",
  ...(FOLD[slot] ? { fold: FOLD[slot] } : {}),
});
const lone: CanvasScreen = { id: "item-help", label: "Item, help", note: "n", route: "/items/7/help", kind: "Item Details", device: "phone" };
const declared = (order: string[], extra: CanvasScreen[] = []): CanvasDeclaration => ({
  title: "Shop",
  note: "n",
  viewport: { w: 1440, h: 900 },
  devices: { phone: { w: 390, h: 844 } },
  flows: [
    {
      id: "all",
      title: "All",
      note: "n",
      groupedOnly: true,
      edges: [],
      screens: [...order.map((one) => version(one[0] as "a" | "b" | "c", one[1] as Slot)), ...extra],
    },
  ],
});
const ids = (declaration: CanvasDeclaration) => layoutKinds(declaration).groups.flatMap((group) => group.nodes.map((node) => node.screen.id));
const EXPECTED = ["ar", "af", "au", "br", "bf", "bu", "cr", "cf", "cu"].map((one) => version(one[0] as "a", one[1] as Slot).id);

describe("the versions of one state inside a section", () => {
  it("come out in one order whatever order the declaration lists them in", () => {
    for (const order of [
      ["au", "bu", "cu", "af", "bf", "cf", "cr", "ar", "br"],
      ["af", "ar", "au", "bu", "br", "bf", "cr", "cu", "cf"],
      ["ar", "bf", "af", "cu", "br", "au", "bu", "cr", "cf"],
    ])
      expect(ids(declared(order))).toEqual(EXPECTED);
  });

  it("keep the states in their declared order, and a frame that is no state's version where it was declared", () => {
    const order = ["bu", "au", "bf", "af", "br", "ar"];
    const out = ids({ ...declared(order), flows: [{ ...declared(order).flows[0], screens: [version("b", "u"), version("a", "u"), lone, version("b", "f"), version("a", "f"), version("b", "r"), version("a", "r")] }] });
    expect(out).toEqual(["phone-item-b", "item-b-folded", "item-b", "phone-item-a", "item-a-folded", "item-a", "item-help"]);
  });

  it("follow the device switch: desktop, tablet, then the phone's regular, folded and unfolded frames", () => {
    const desk: CanvasScreen = { id: "item-a--desktop", label: "Item, A", note: "n", route: "/items/7", kind: "Item Details" };
    const tab: CanvasScreen = { id: "item-a-tablet", label: "Item, A", note: "n", route: "/items/7", kind: "Item Details", device: "tablet" };
    const declaration = declared(["au", "ar", "af"], [tab, desk]);
    expect(ids(declaration)).toEqual(["item-a--desktop", "item-a-tablet", "phone-item-a", "item-a-folded", "item-a"]);
  });

  it("are read from a twin, an id, a name or the same page and steps, and never from a name alone on another page or pin", () => {
    const at = (id: string, extra: Partial<CanvasScreen>): CanvasScreen => ({ id, label: id, note: "n", route: "/p", kind: "K", ...extra });
    const run = (screens: CanvasScreen[]) => ids({ ...declared([]), flows: [{ id: "f", title: "f", note: "n", groupedOnly: true, edges: [], screens }] });
    /* A declared twin, either way round. */
    expect(run([at("x", {}), at("y", { route: "/other" }), at("z", { device: "tablet", twin: "x", route: "/r" })])).toEqual(["x", "z", "y"]);
    /* The same id but for its device ending. */
    expect(run([at("x--phone", { device: "phone" }), at("y", { route: "/other" }), at("x", { route: "/r" })])).toEqual(["x", "x--phone", "y"]);
    /* The same page and pin reached by the same steps. */
    const steps = [{ click: "Size" }];
    expect(run([at("s1", { device: "phone", steps }), at("t", { route: "/other" }), at("s2", { steps })])).toEqual(["s2", "s1", "t"]);
    /* The same name on another page path, or with another pin, is another state. */
    expect(run([at("n1", { label: "Same", device: "phone" }), at("m", { route: "/other" }), at("n2", { label: "Same", route: "/q" })])).toEqual(["n1", "m", "n2"]);
    expect(run([at("n1", { label: "Same", device: "phone" }), at("m", { route: "/other" }), at("n2", { label: "Same", state: "busy" })])).toEqual(["n1", "m", "n2"]);
  });
});
