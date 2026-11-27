/* Written by design-canvas: the layout the Design System's parts are drawn inside. system-generate.mjs writes the layout most of
   the app's pages share here; until it runs, the parts are drawn inside the root layout alone. */
import type { ReactNode } from "react";

export function SpecimenFrame({ children }: { children: ReactNode }) {
  return <>{children}</>;
}
