import { describe, expect, it } from "vitest";

import { frameNamer, variantName } from "../frame-name";
import type { CanvasDeclaration, CanvasScreen } from "../types";

/**
 * Where one device tab holds more than one kind of that device (a regular phone and a foldable's two folds), the canvas builds
 * each frame's name itself, "<device or variant>: <screen>", from what the frame declares (its device and fold, and the names the
 * canvas declares for its devices), never from words typed into the label. Device words a label already holds are taken out, so
 * nothing is said twice; a screen's real name keeps its words. A tab with one kind of device keeps today's names.
 */
const at = (id: string, label: string, extra: Partial<CanvasScreen> = {}): CanvasScreen => ({ id, label, note: "n", route: `/${id}`, kind: "Home", device: "phone", ...extra });
const canvas = (screens: CanvasScreen[], names?: { name?: string; foldable?: string }, explorations: CanvasScreen[] = []): CanvasDeclaration => ({
  title: "Shop",
  note: "n",
  viewport: { w: 1440, h: 900 },
  devices: { phone: { w: 390, h: 844, ...(names ?? {}) } },
  flows: [{ id: "all", title: "All", note: "n", groupedOnly: true, edges: [], screens }],
  ...(explorations.length ? { explorations: [{ id: "q", surface: "Home", title: "Q", note: "n", screens: explorations }] } : {}),
});
const THREE = [at("home", "Home"), at("home-folded", "Home, folded", { fold: "folded" }), at("home-unfolded", "Home, unfolded", { fold: "unfolded" })];
const names = (declaration: CanvasDeclaration, screens = declaration.flows[0].screens) => screens.map(frameNamer(declaration));

describe("a frame's name on a tab with several kinds of one device", () => {
  it("is built from the declared device names: the regular device's, then the foldable's with its fold", () => {
    expect(names(canvas(THREE, { name: "iPhone 17 Pro", foldable: "Duo" }))).toEqual(["iPhone 17 Pro: Home", "Duo Folded: Home", "Duo Unfolded: Home"]);
  });

  it("uses the canvas's own words where the canvas names no device", () => {
    expect(names(canvas(THREE))).toEqual(["Phone: Home", "Phone Folded: Home", "Phone Unfolded: Home"]);
    expect(variantName(canvas(THREE), "tablet", "folded")).toBe("Tablet Folded");
    expect(variantName(canvas(THREE, { foldable: "Duo" }), "phone", undefined)).toBe("Phone");
  });

  it("keeps today's names on a tab with one kind of device, and on the other devices' tabs", () => {
    const one = canvas([at("home", "Home, iPhone"), at("cart", "Cart")]);
    expect(names(one)).toEqual(["Home, iPhone", "Cart"]);
    const folds = canvas([at("home-folded", "Home, folded", { fold: "folded" }), at("home-unfolded", "Home, unfolded", { fold: "unfolded" })]);
    expect(names(folds)).toEqual(["Phone Folded: Home", "Phone Unfolded: Home"]);
    const desk = at("home-desk", "Home", { device: undefined });
    expect(names(canvas([...THREE, desk]), [desk])).toEqual(["Home"]);
  });

  it("takes device words out of a declared label wherever the label says the device, never inside a screen's real name", () => {
    const named = { name: "iPhone 17 Pro", foldable: "Duo" };
    const cases: Array<[CanvasScreen, string]> = [
      [at("a", "iPhone 17 Pro home"), "iPhone 17 Pro: home"],
      [at("b", "iPhone 17 Pro: Home"), "iPhone 17 Pro: Home"],
      [at("c", "Home (iPhone 17 Pro)"), "iPhone 17 Pro: Home"],
      [at("d", "Home, folded", { fold: "folded" }), "Duo Folded: Home"],
      [at("e", "Home (unfolded)", { fold: "unfolded" }), "Duo Unfolded: Home"],
      [at("f", "Duo Folded - Home", { fold: "folded" }), "Duo Folded: Home"],
      [at("g", "Home, Duo Unfolded", { fold: "unfolded" }), "Duo Unfolded: Home"],
      [at("h", "Home, unfolded, empty", { fold: "unfolded" }), "Duo Unfolded: Home, empty"],
      [at("i", "Duo home", { fold: "folded" }), "Duo Folded: home"],
      /* Real names keep their words: a screen called Folded Laundry, a Phone Settings page, an Unfolded Map. */
      [at("j", "Folded Laundry", { fold: "folded" }), "Duo Folded: Folded Laundry"],
      [at("k", "Phone Settings"), "iPhone 17 Pro: Phone Settings"],
      [at("l", "Unfolded Map, loading", { fold: "unfolded" }), "Duo Unfolded: Unfolded Map, loading"],
      /* Another fold's word is not this frame's device: it stays. */
      [at("m", "Home, folded"), "iPhone 17 Pro: Home, folded"],
    ];
    const declaration = canvas([...THREE, ...cases.map(([screen]) => screen)], named);
    const nameOf = frameNamer(declaration);
    for (const [screen, built] of cases) expect(nameOf(screen)).toBe(built);
    /* The canvas's own word "Phone" is taken out only where it is set off, as a device word. */
    const plain = frameNamer(canvas([...THREE, at("n", "Phone Settings"), at("o", "Settings, phone")]));
    expect(plain(at("n", "Phone Settings"))).toBe("Phone: Phone Settings");
    expect(plain(at("o", "Settings, phone"))).toBe("Phone: Settings");
  });

  it("says the device once, before the screen's own name, also when that name holds a colon", () => {
    const named = { name: "iPhone 17 Pro", foldable: "Duo" };
    const cases: Array<[CanvasScreen, string]> = [
      [at("p", "Product Details: Price", { fold: "folded" }), "Duo Folded: Product Details: Price"],
      [at("q", "Duo Folded: Product Details: Price", { fold: "folded" }), "Duo Folded: Product Details: Price"],
      [at("r", "Product Details: Price, folded", { fold: "folded" }), "Duo Folded: Product Details: Price"],
      /* A state's own words stay exactly as declared. */
      [at("s", "Home, empty, sheet open", { fold: "unfolded" }), "Duo Unfolded: Home, empty, sheet open"],
      /* A label that is only a canvas word keeps it; one that is only the declared name leaves the name alone. */
      [at("t", "Folded", { fold: "folded" }), "Duo Folded: Folded"],
      [at("u", "iPhone 17 Pro"), "iPhone 17 Pro"],
    ];
    const nameOf = frameNamer(canvas([...THREE, ...cases.map(([screen]) => screen)], named));
    for (const [screen, built] of cases) expect(nameOf(screen)).toBe(built);
  });

  it("leaves an exploration's frames as their question map names them", () => {
    const option = at("opt", "Option 1, folded", { fold: "folded" });
    const declaration = canvas(THREE, undefined, [option]);
    expect(frameNamer(declaration)(option)).toBe("Option 1, folded");
  });
});
