/**
 * A phone canvas that declares no phone size, as a device canvas whose explorer wrote none: regular phone frames and a foldable's
 * folded frames, some with pictures and some still waiting for theirs. tool/tests/phone-sizes-page.test.mjs writes the pictures.
 */
import type { CanvasDeclaration, CanvasRegistry, CanvasScreen } from "../core/types";

const at = (id: string, label: string, extra: Partial<CanvasScreen> = {}): CanvasScreen => ({
  id,
  label,
  note: "A lab frame",
  route: `/${id}`,
  kind: "Lists",
  device: "phone",
  ...extra,
});

export const SIZES: CanvasDeclaration = {
  title: "Sizes",
  note: "Phone frames with and without pictures",
  viewport: { w: 1440, h: 900 },
  frameScale: 0.8,
  flows: [
    {
      id: "lists",
      title: "Lists",
      note: "The lists",
      groupedOnly: true,
      edges: [],
      screens: [
        at("list", "List"),
        at("list-empty", "List empty"),
        at("list-folded", "List", { fold: "folded" }),
        at("list-empty-folded", "List empty", { fold: "folded" }),
      ],
    },
  ],
};

export const CANVASES: CanvasRegistry = { sizes: SIZES };
