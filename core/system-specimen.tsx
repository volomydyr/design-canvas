"use client";

/**
 * The specimen page: one component set or a batch of them, every cell rendered alone, for `system-capture.mjs` to photograph.
 *
 * Reached at `/design-canvas/system/<set>` through a one-line stub (Next), or at any page with `?design-canvas-system=<set>`
 * where an app draws it in its page slot (a React app outside Next: stubs/web/canvas-page.tsx). Nobody reviews this page: each
 * cell is one variant of the part, with neutral content on a plain ground, photographed alone.
 *
 * It reads no router. The sets come as `ids` from the page that draws it (Next's stub passes its route's `set`), else from the
 * address once the page has mounted (`specimenIdsOf` in system.ts); `notFound`, when given, is how the page answers where the
 * tool must not exist (Next's stub passes Next's own), and without it the page draws nothing there.
 *
 * The page also carries the declaration, as JSON without the render functions, so the capture learns what to shoot from
 * the same file that renders it and never imports project code itself. Any slug, known or not, carries it, which is how
 * the capture lists the sets: it asks for `/design-canvas/system/_`.
 *
 * No transitions and no animations here: a still must show the state, not a frame half way into it.
 */
import { Component, type ReactNode, useEffect, useState } from "react";

import { canvasHidden } from "./types";
import { specimenCellOf, specimenIdsOf, systemCellKey, systemProblems, type SystemDeclaration } from "./system";

/**
 * One cell that throws (a part that needs data or a provider to render alone) is that cell's failure, never the set's: it
 * renders a marked empty cell, which the capture reports by name, and every other cell still draws.
 */
class CellBoundary extends Component<{ children: ReactNode }, { failed: string | null }> {
  state = { failed: null as string | null };
  static getDerivedStateFromError(error: unknown) {
    return { failed: String((error as Error)?.message ?? error).split("\n")[0].slice(0, 200) };
  }
  render() {
    return this.state.failed !== null ? <span data-system-failed={this.state.failed} /> : this.props.children;
  }
}

/** The two grounds a part is photographed on. The dark one is for inverse parts. */
export const SYSTEM_GROUND = { light: "#ffffff", dark: "#0f1b24" } as const;
/** Room around the part inside its picture, so a focus ring or a shadow is never cut. */
export const SYSTEM_CELL_PAD = 20;

export function SystemSpecimen({ system, ids, notFound }: { system: SystemDeclaration; ids?: string; notFound?: () => never }) {
  /* Where the tool must not exist the page is not there: the router's own answer when one is given, else nothing at all. The
     answer never changes while the page lives, so the hooks below always run in the same order. */
  if (canvasHidden()) {
    notFound?.();
    return null;
  }
  /* The address, read after mount so the first render matches the server: the one cell an overlay is rendered alone for
     (`?cell=<block>/<row>/<column>`), and the sets when the page that draws this one did not name them. */
  const [address, setAddress] = useState<{ only: string | null; ids: string | null } | undefined>(undefined);
  useEffect(() => setAddress({ only: specimenCellOf(window.location), ids: specimenIdsOf(window.location) }), []);
  const only = address?.only;
  /* One set, or several on one page (`a,b,c`): the capture loads a batch once and photographs every cell from it. */
  const wantedIds = decodeURIComponent(ids ?? address?.ids ?? "").split(",").filter(Boolean);
  /* An overlay opened in place: on a batch page the capture asks for one overlay cell at a time with a `canvas-system-cell`
     event ({ set, cell }, or nothing to close it), so an overlay costs no page load. */
  const [showing, setShowing] = useState<{ set: string; cell: string } | null>(null);
  useEffect(() => {
    const listen = (event: Event) => {
      const asked = (event as CustomEvent<{ set?: string; cell?: string } | null>).detail;
      setShowing(asked?.set && asked.cell ? { set: asked.set, cell: asked.cell } : null);
    };
    window.addEventListener("canvas-system-cell", listen);
    return () => window.removeEventListener("canvas-system-cell", listen);
  }, []);
  const problems = systemProblems(system);
  const shown = system.sets.filter((one) => wantedIds.includes(one.id));
  const described = {
    problems,
    sets: system.sets.map((one) => ({
      id: one.id,
      name: one.name,
      group: one.group,
      source: one.source,
      blocks: one.blocks.map((block) => ({
        id: block.id,
        title: block.title,
        overlay: block.overlay,
        rows: block.rows,
        columns: block.columns,
        cells: Object.fromEntries(
          wantedIds.includes(one.id)
            ? block.rows.flatMap((row) =>
                block.columns.map((column) => [systemCellKey(block.id, row.id, column.id), column.force ?? null] as const),
              )
            : [],
        ),
      })),
    })),
  };
  return (
    <main
      /* Ready once the page has read which cell it is for: the capture waits for this, never for a fixed time. */
      data-system-ready={address === undefined ? undefined : ""}
      /* Which overlay is open in place, so the capture shoots it only once it is on the page. */
      data-system-showing={showing ? `${showing.set}:${showing.cell}` : undefined}
      style={{ background: only || showing ? SYSTEM_GROUND.light : "#e9ecef", minHeight: "100vh", padding: only ? 160 : 24 }}
    >
      <style>{`*,*::before,*::after{transition:none!important;animation:none!important;caret-color:transparent!important}`}</style>
      <script
        id="canvas-system"
        type="application/json"
        /* JSON inside a script tag: `<` is escaped so no string in a label can close the tag. */
        dangerouslySetInnerHTML={{ __html: JSON.stringify(described).replace(/</g, "\\u003c") }}
      />
      {problems.length === 0 && address !== undefined
        ? shown.map((set) => (
            /* Each set apart, its cells found by its id: a batch page holds several. */
            <div key={set.id} data-system-set={set.id}>
              {set.blocks.map((block) => (
                <section key={block.id} style={{ display: "flex", flexWrap: "wrap", gap: 16, marginBottom: 32 }}>
                  {block.rows.flatMap((row) =>
                    block.columns.map((column) => {
                      const key = systemCellKey(block.id, row.id, column.id);
                      /* An overlay renders only when its own cell is asked for: two open dialogs on one page would cover each other. */
                      if (block.overlay && only !== key && !(showing?.set === set.id && showing.cell === key)) return null;
                      if (!block.overlay && only) return null;
                      /* A cell whose own render throws is that cell's failure, never the page's: other sets share this page. */
                      let part: ReactNode;
                      try {
                        part = block.render(row.id, column.id);
                      } catch (error) {
                        part = <span data-system-failed={String((error as Error)?.message ?? error).split("\n")[0].slice(0, 200)} />;
                      }
                      if (part === null || part === undefined) return null;
                      return (
                        <div
                          key={key}
                          data-system-cell={key}
                          data-system-force={column.force ?? ""}
                          style={{
                            display: "inline-flex",
                            alignItems: "center",
                            justifyContent: "center",
                            padding: SYSTEM_CELL_PAD,
                            background: row.dark ? SYSTEM_GROUND.dark : SYSTEM_GROUND.light,
                          }}
                        >
                          <div data-system-target="" style={{ display: "inline-flex" }}>
                            <CellBoundary>{part}</CellBoundary>
                          </div>
                        </div>
                      );
                    }),
                  )}
                </section>
              ))}
            </div>
          ))
        : null}
    </main>
  );
}
