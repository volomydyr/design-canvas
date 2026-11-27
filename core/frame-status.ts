/**
 * design-canvas core: which frames are shown. A frame whose capture failed is never drawn; the capture and the canvas check
 * name it to the agent until a capture of it passes.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import type { CanvasDeclaration, CanvasScreen, CanvasShot } from "./types";

/**
 * A frame whose capture failed: a claim the picture does not prove, or a picture that never held still on a screen not declared
 * to move. It is never shown (`withoutFailed`).
 */
export function shotFailed(shot: CanvasShot | null | undefined, screen: Pick<CanvasScreen, "animated">): boolean {
  return (shot?.claims ?? []).some((claim) => !claim.met) || (shot?.stable === false && !screen.animated);
}

/**
 * The declaration as the canvas shows it: every frame whose capture failed left out, with the steps under it and the edges to
 * and from it, so the canvas shows only pictures that prove what they claim.
 */
export function withoutFailed(declaration: CanvasDeclaration, shots: Record<string, CanvasShot> | null | undefined): CanvasDeclaration {
  if (!shots) return declaration;
  const gone = (screens: CanvasScreen[]) => {
    const failed = new Set(screens.filter((screen) => shotFailed(shots[screen.id], screen)).map((screen) => screen.id));
    for (const screen of screens) if (screen.under && failed.has(screen.under)) failed.add(screen.id);
    return failed;
  };
  const flows = declaration.flows.map((flow) => {
    const failed = gone(flow.screens);
    if (failed.size === 0) return flow;
    return { ...flow, screens: flow.screens.filter((screen) => !failed.has(screen.id)), edges: flow.edges.filter((edge) => !failed.has(edge.from) && !failed.has(edge.to)) };
  });
  const explorations = declaration.explorations?.map((exploration) => {
    const failed = gone(exploration.screens);
    return failed.size === 0 ? exploration : { ...exploration, screens: exploration.screens.filter((screen) => !failed.has(screen.id)) };
  });
  return { ...declaration, flows, ...(explorations ? { explorations } : {}) };
}
