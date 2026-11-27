/**
 * A phone app compared page by page, declared as two long lists of screens with no edges and no `groupedOnly`, after an explorer
 * run that wrote no flows (`../generated/pages.json`). An invented app: the shape behind tool/tests/edgeless-sets.test.mjs and
 * core/__tests__/edgeless-sets.test.ts. Such lists are sets to compare, so the canvas draws them under Grouped Screens only and
 * User Flows shows its empty state.
 */
import type { CanvasDeclaration, CanvasFlow, CanvasRegistry, CanvasScreen } from "../core/types";

import explored from "../generated/pages.json";

const KINDS = ["Home", "Lists", "Details", "Forms", "Settings"];

/** One page of the invented app, filed under a kind in turn. */
const page = (part: string, n: number): CanvasScreen => ({
  id: `${part}-${n}`,
  label: `${part === "first" ? "Page" : "Screen"} ${n}`,
  note: "One page of the app, as it first shows",
  route: `/${part}/${n}`,
  kind: KINDS[n % KINDS.length],
  device: "phone",
});

const pages = (part: string, count: number) => Array.from({ length: count }, (_, at) => page(part, at + 1));

export const PAGES: CanvasDeclaration = {
  title: "Pages",
  note: "Every page of the app, side by side",
  viewport: { w: 1440, h: 900 },
  devices: { phone: { w: 390, h: 844 } },
  frameScale: 0.8,
  kinds: KINDS.map((id) => ({ id, whatBelongs: `Pages of the ${id.toLowerCase()} kind` })),
  flows: [
    ...(explored.flows as CanvasFlow[]),
    { id: "first-half", title: "First half", note: "The first pages, one by one", screens: pages("first", 14), edges: [] },
    { id: "second-half", title: "Second half", note: "The other pages, one by one", screens: pages("second", 12), edges: [] },
  ],
};

export const CANVASES: CanvasRegistry = {
  pages: PAGES,
};
