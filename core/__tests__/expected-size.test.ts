import { describe, expect, it } from "vitest";

import { expectedViewport, frameSize, layoutKinds, PHONE_VIEWPORT } from "../graph-layout";
import type { CanvasDeclaration, CanvasScreen } from "../types";

/**
 * A frame with no picture yet takes the size its picture will have, on its own device: the screen's `viewport`, else the size of
 * the pictures already taken on the same device and fold (whole-page pictures left out), else the canvas's declared device size,
 * else the device's own default (a phone in portrait, a tablet in landscape, the canvas `viewport` on the desktop). The layout
 * box puts a picture's own size first; the size the frame's Open window and its box before the picture use never does, so a
 * whole-page picture does not stretch the Open window.
 */
const at = (id: string, extra: Partial<CanvasScreen> = {}): CanvasScreen => ({ id, label: id, note: "n", route: `/${id}`, kind: "K", ...extra });
const canvas = (screens: CanvasScreen[], extra: Partial<CanvasDeclaration> = {}): CanvasDeclaration => ({
  title: "T",
  note: "n",
  viewport: { w: 1440, h: 900 },
  frameScale: 1,
  flows: [{ id: "f", title: "f", note: "n", groupedOnly: true, edges: [], screens }],
  ...extra,
});
type Sizes = Record<string, { w: number; h: number }>;
const pictures = (sizes: Sizes) => (id: string) => sizes[id];

describe("the size of a frame before its picture", () => {
  it("is a phone in portrait on a phone, not the desktop's landscape box", () => {
    const phone = at("home", { device: "phone" });
    const declaration = canvas([phone]);
    expect(expectedViewport(phone, declaration)).toEqual(PHONE_VIEWPORT);
    expect(frameSize(phone, declaration)).toEqual(PHONE_VIEWPORT);
  });

  it("is what the pictures on the same device and fold already have, so the box does not jump when its picture lands", () => {
    const screens = [
      at("a", { device: "phone" }),
      at("b", { device: "phone" }),
      at("c", { device: "phone", fold: "folded" }),
      at("d", { device: "phone", fold: "folded" }),
      at("long", { device: "phone", fullPage: true }),
    ];
    const taken = pictures({ a: { w: 402, h: 874 }, c: { w: 466, h: 678 }, long: { w: 402, h: 3000 } });
    const declaration = canvas(screens);
    expect(frameSize(screens[1], declaration, taken)).toEqual({ w: 402, h: 874 });
    expect(frameSize(screens[3], declaration, taken)).toEqual({ w: 466, h: 678 });
    /* Once the picture exists, the box is the same. */
    expect(frameSize(screens[1], declaration, pictures({ ...{ a: { w: 402, h: 874 }, c: { w: 466, h: 678 } }, b: { w: 402, h: 874 } }))).toEqual(frameSize(screens[1], declaration, taken));
    /* A fold with no picture on it yet, and a phone with pictures only on the desktop: the device's own default. */
    expect(expectedViewport(at("u", { device: "phone", fold: "unfolded" }), declaration, taken)).toEqual(PHONE_VIEWPORT);
    const onDesk = canvas([at("x"), at("y", { device: "phone" })]);
    expect(expectedViewport(onDesk.flows[0].screens[1], onDesk, pictures({ x: { w: 1440, h: 900 } }))).toEqual(PHONE_VIEWPORT);
  });

  it("settles on one size when the pictures on a device disagree: the most common, then the declared size, then the first seen", () => {
    const screens = ["a", "b", "c", "d", "e"].map((id) => at(id, { device: "phone" }));
    const declaration = canvas(screens, { devices: { phone: { w: 390, h: 844 } } });
    const two = { a: { w: 402, h: 874 }, b: { w: 402, h: 874 }, c: { w: 390, h: 844 } };
    expect(expectedViewport(screens[4], declaration, pictures(two))).toEqual({ w: 402, h: 874 });
    const tied = { a: { w: 402, h: 874 }, b: { w: 390, h: 844 } };
    expect(expectedViewport(screens[4], declaration, pictures(tied))).toEqual({ w: 390, h: 844 });
    const undeclared = canvas(screens);
    expect(expectedViewport(screens[4], undeclared, pictures({ b: { w: 430, h: 932 }, a: { w: 402, h: 874 } }))).toEqual({ w: 402, h: 874 });
  });

  it("keeps a screen's own viewport, the declared device size, and the tablet's and desktop's defaults", () => {
    const own = at("o", { device: "phone", viewport: { w: 844, h: 390 } });
    const tablet = at("t", { device: "tablet" });
    const desk = at("d", { viewport: { w: 1280, h: 800 } });
    const declaration = canvas([own, tablet, desk, at("p", { device: "phone" })], { devices: { phone: { w: 390, h: 844 } } });
    expect(expectedViewport(own, declaration)).toEqual({ w: 844, h: 390 });
    expect(expectedViewport(declaration.flows[0].screens[3], declaration)).toEqual({ w: 390, h: 844 });
    expect(expectedViewport(tablet, declaration)).toEqual({ w: 1024, h: 768 });
    expect(expectedViewport(desk, declaration)).toEqual({ w: 1280, h: 800 });
    expect(expectedViewport(at("plain"), declaration)).toEqual({ w: 1440, h: 900 });
  });

  it("never takes a picture's own size, so a whole-page picture leaves Open's window the device's size", () => {
    const long = at("long", { fullPage: true });
    const declaration = canvas([long, at("other")]);
    const taken = pictures({ long: { w: 1440, h: 4200 }, other: { w: 1440, h: 900 } });
    expect(expectedViewport(long, declaration, taken)).toEqual({ w: 1440, h: 900 });
    expect(frameSize(long, declaration, taken)).toEqual({ w: 1440, h: 4200 });
  });

  it("gives a section the same layout before and after a phone's picture lands", () => {
    const screens = [at("a", { device: "phone" }), at("b", { device: "phone" }), at("c", { device: "phone", fold: "folded" })];
    /* No phone size declared, as on a device canvas whose explorer wrote none. */
    const declaration = canvas(screens);
    const before = layoutKinds(declaration, pictures({ a: { w: 402, h: 874 }, c: { w: 466, h: 678 } }));
    const after = layoutKinds(declaration, pictures({ a: { w: 402, h: 874 }, b: { w: 402, h: 874 }, c: { w: 466, h: 678 } }));
    expect(before.groups[0].nodes.map(({ x, y, w, h }) => ({ x, y, w, h }))).toEqual(after.groups[0].nodes.map(({ x, y, w, h }) => ({ x, y, w, h })));
  });
});
