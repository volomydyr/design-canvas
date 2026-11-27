import { describe, expect, it } from "vitest";

import { canvasSectionAnchors } from "../anchors";
import { layoutKinds } from "../graph-layout";
import type { CanvasDeclaration, CanvasFlow, CanvasScreen } from "../types";

/**
 * Grouped Screens orders its sections by the canvas's declared `kinds`, and a section named "<Page>: <part>" sits directly
 * after the "<Page>" section, after that page's earlier parts, in their declared order. The order is the same on every device,
 * whatever order the frames are declared in: an explorer's flow first and hand-written parts after it must not pull a page's
 * parts away from the page.
 */
const screen = (id: string, kind: string, device?: "phone"): CanvasScreen => ({ id, label: id, note: "n", route: `/${id}`, kind, ...(device ? { device } : {}) });
const flow = (id: string, screens: CanvasScreen[]): CanvasFlow => ({ id, title: id, note: "n", screens, edges: [] });
const kinds = (...ids: string[]) => ids.map((id) => ({ id, whatBelongs: `${id} frames` }));
const order = (declaration: CanvasDeclaration) => layoutKinds(declaration).groups.map((group) => group.title);

/** The page's own states come first in the explorer's flow, its parts only in the hand-written flows after other pages. */
const DECLARED: CanvasDeclaration = {
  title: "Shop",
  note: "n",
  viewport: { w: 1440, h: 900 },
  devices: { phone: { w: 390, h: 844 } },
  kinds: kinds("Home", "Item Details", "Orders", "Help", "Item Details: Size", "Item Details: Price", "Item Details: Remove"),
  flows: [
    flow("explored", [
      screen("home", "Home"),
      screen("home-phone", "Home", "phone"),
      screen("item", "Item Details"),
      screen("item-phone", "Item Details", "phone"),
      screen("item-busy", "Item Details"),
      screen("orders", "Orders"),
      screen("orders-phone", "Orders", "phone"),
      screen("help", "Help"),
      screen("help-phone", "Help", "phone"),
    ]),
    flow("parts", [
      screen("remove", "Item Details: Remove"),
      screen("remove-phone", "Item Details: Remove", "phone"),
      screen("remove-sure", "Item Details: Remove"),
      screen("size", "Item Details: Size"),
      screen("size-phone", "Item Details: Size", "phone"),
      screen("price", "Item Details: Price"),
      screen("price-phone", "Item Details: Price", "phone"),
    ]),
  ],
};

const EXPECTED = ["Home", "Item Details", "Item Details: Size", "Item Details: Price", "Item Details: Remove", "Orders", "Help"];

/** The canvas page's cut for one device: that device's frames only (`onDevice` in canvas-view.tsx). */
const onDevice = (declaration: CanvasDeclaration, phone: boolean): CanvasDeclaration => ({
  ...declaration,
  flows: declaration.flows
    .map((one) => ({ ...one, screens: one.screens.filter((each) => (each.device === "phone") === phone) }))
    .filter((one) => one.screens.length > 0),
});

describe("the order of Grouped Screens' sections", () => {
  it("follows the declared kinds, each page's parts right after the page", () => {
    expect(order(DECLARED)).toEqual(EXPECTED);
  });

  it("is the same on every device", () => {
    expect(order(onDevice(DECLARED, false))).toEqual(EXPECTED);
    expect(order(onDevice(DECLARED, true))).toEqual(EXPECTED);
  });

  it("puts a page's parts after the page when the canvas declares no kinds, the pages in the order they are first met", () => {
    const { kinds: _kinds, ...undeclared } = DECLARED;
    expect(order(undeclared)).toEqual(["Home", "Item Details", "Item Details: Remove", "Item Details: Size", "Item Details: Price", "Orders", "Help"]);
  });

  it("keeps a part whose page is no section where its own name falls, and a part of a part after that part", () => {
    const declaration: CanvasDeclaration = {
      ...DECLARED,
      kinds: kinds("Home", "Camera: Flash", "Item Details", "Item Details: Price: History", "Orders", "Item Details: Price"),
      flows: [flow("all", [screen("flash", "Camera: Flash"), screen("item", "Item Details"), screen("history", "Item Details: Price: History"), screen("home", "Home"), screen("orders", "Orders"), screen("price", "Item Details: Price")])],
    };
    expect(order(declaration)).toEqual(["Home", "Camera: Flash", "Item Details", "Item Details: Price", "Item Details: Price: History", "Orders"]);
  });

  it("gives the anchors and the team page the same order", () => {
    expect(canvasSectionAnchors(DECLARED).filter((one) => one.view === "kinds").map((one) => one.group)).toEqual(EXPECTED.map((one) => `kind-${one}`));
  });
});
