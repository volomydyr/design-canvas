/**
 * A canvas whose phone tab holds three kinds of phone: a regular one and a foldable's two folds, named by the canvas
 * (`devices.phone.name` and `.foldable`). Its labels say the device in different places and its versions are listed in mixed
 * orders, as hand declarations do. A second canvas has one kind of phone. An invented app: the shape behind
 * tool/tests/phone-kinds-page.test.mjs.
 */
import type { CanvasDeclaration, CanvasRegistry, CanvasScreen } from "../core/types";

const at = (id: string, label: string, route: string, extra: Partial<CanvasScreen> = {}): CanvasScreen => ({
  id,
  label,
  note: "A lab frame",
  route,
  kind: "Orders",
  device: "phone",
  ...extra,
});

export const KINDS: CanvasDeclaration = {
  title: "Orders",
  note: "One page on three kinds of phone",
  viewport: { w: 1440, h: 900 },
  devices: { phone: { w: 390, h: 844, name: "Pocket 12", foldable: "Fold One" } },
  frameScale: 0.8,
  flows: [
    {
      id: "explored",
      title: "Orders",
      note: "The page on the foldable's inner screen",
      groupedOnly: true,
      edges: [],
      screens: [
        at("orders", "Orders, unfolded", "/orders", { fold: "unfolded" }),
        at("orders-empty", "Orders empty", "/orders?empty=1", { fold: "unfolded" }),
      ],
    },
    {
      id: "folded",
      title: "Orders, folded",
      note: "The same states on the outer screen",
      groupedOnly: true,
      edges: [],
      screens: [
        at("orders-folded", "Orders (folded)", "/orders", { fold: "folded" }),
        at("orders-empty-folded", "Fold One Folded - Orders empty", "/orders?empty=1", { fold: "folded" }),
      ],
    },
    {
      id: "regular",
      title: "Orders on a regular phone",
      note: "The same states on a regular phone",
      groupedOnly: true,
      edges: [],
      screens: [
        at("orders-empty-phone", "Pocket 12 Orders empty", "/orders?empty=1"),
        at("orders-phone", "Orders", "/orders"),
      ],
    },
  ],
};

export const ONE_PHONE: CanvasDeclaration = {
  title: "One phone",
  note: "One kind of phone",
  viewport: { w: 1440, h: 900 },
  devices: { phone: { w: 390, h: 844, name: "Pocket 12" } },
  frameScale: 0.8,
  flows: [
    {
      id: "only",
      title: "Orders",
      note: "The page on one phone",
      groupedOnly: true,
      edges: [],
      screens: [at("one-orders", "Orders", "/orders"), at("one-orders-empty", "Orders empty", "/orders?empty=1")],
    },
  ],
};

export const CANVASES: CanvasRegistry = { kinds: KINDS, "one-phone": ONE_PHONE };
