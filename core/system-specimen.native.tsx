/**
 * The Design System's specimen in a React Native app: one component set or a batch of them, every cell drawn alone, for the
 * device capture (tool/system-capture-device.mjs) to photograph on the simulator or emulator.
 *
 * The React Native counterpart of system-specimen.tsx, from the same declaration (`design-canvas/project/system.tsx`, the
 * `SystemDeclaration` of ./system.ts). The canvas's part in the app (project/canvas-native.tsx) draws it over the app, inside
 * the app's own providers (theme, safe area, data), when the canvas opens `/design-canvas/system/<set>,<set>` or sends the
 * `specimen` command. Nobody reviews it: each cell is one variant of the part, with the content the screens give it, on a plain
 * ground.
 *
 * The device reads it through its tree, by test ids (the marks in tool/drivers/contract.mjs):
 *   canvas-cell:<set>/<row>/<column>   one cell (the part with its room around it), the row and column ids of its block
 *   canvas-system-ready                 the specimen has drawn what it was asked for
 *   canvas-cell-failed:<why>            a cell whose part threw while drawing, inside its cell, so the others still draw
 * A combination the part does not have (`render` answers null) draws no cell. `?cell=<block>/<row>/<column>` draws that one cell
 * alone, which is how an overlay block (a dialog, a sheet) is shown: never two at once.
 *
 * Pressed is not drawn: a press here is a call to the part's handler, not a finger on it, and the `force` columns the browser
 * sets (hover, focus, active) are drawn at rest. A part with several blocks keeps its first block's cell where two blocks share
 * a row and a column id, as the device marks carry no block.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import { Component, type ReactNode } from "react";
import { ScrollView, Text, View } from "react-native";

import { systemCellKey, systemProblems, type SystemDeclaration } from "./system";

/** The two grounds a part is drawn on, as on the web specimen. The dark one is for inverse parts. */
export const SYSTEM_GROUND = { light: "#ffffff", dark: "#0f1b24" } as const;
/** Room around the part inside its cell, in points, so a shadow or a focus ring is never cut. */
export const SYSTEM_CELL_PAD = 20;

/** A cell whose part throws while it draws (it needs data or a provider the specimen lacks) is that cell's failure only. */
class CellBoundary extends Component<{ children: ReactNode }, { failed: string | null }> {
  state = { failed: null as string | null };
  static getDerivedStateFromError(error: unknown) {
    return { failed: String((error as Error)?.message ?? error).split("\n")[0].slice(0, 200) };
  }
  render() {
    return this.state.failed !== null ? <Failed why={this.state.failed} /> : this.props.children;
  }
}

function Failed({ why }: { why: string }) {
  return (
    <Text testID={`canvas-cell-failed:${why}`} style={{ fontSize: 11, color: "#b42318" }}>
      {why}
    </Text>
  );
}

export function SystemSpecimenNative({ system, sets, cell = null }: { system: SystemDeclaration; sets: string[]; cell?: string | null }) {
  const problems = systemProblems(system);
  const shown = system.sets.filter((one) => sets.includes(one.id));
  const seen = new Set<string>();
  return (
    <ScrollView testID="canvas-system" style={{ flex: 1, backgroundColor: cell ? SYSTEM_GROUND.light : "#e9ecef" }} contentContainerStyle={{ padding: cell ? 40 : 16 }}>
      {problems.length > 0 ? <Text testID="canvas-system-problems">{problems.join("\n")}</Text> : null}
      {problems.length === 0
        ? shown.map((set) => (
            <View key={set.id} testID={`canvas-set:${set.id}`} style={{ marginBottom: 24 }}>
              {set.blocks.map((block) => (
                <View key={block.id} style={{ flexDirection: "row", flexWrap: "wrap", gap: 16, marginBottom: 16 }}>
                  {block.rows.flatMap((row) =>
                    block.columns.map((column) => {
                      const key = systemCellKey(block.id, row.id, column.id);
                      /* An overlay draws only when its own cell is asked for, and a cell asked for draws alone. */
                      if (cell ? cell !== key : block.overlay) return null;
                      const tag = `canvas-cell:${set.id}/${row.id}/${column.id}`;
                      if (seen.has(tag)) return null;
                      let part: ReactNode;
                      try {
                        part = block.render(row.id, column.id);
                      } catch (error) {
                        part = <Failed why={String((error as Error)?.message ?? error).split("\n")[0].slice(0, 200)} />;
                      }
                      if (part === null || part === undefined) return null;
                      seen.add(tag);
                      return (
                        <View
                          key={key}
                          testID={tag}
                          collapsable={false}
                          style={{ alignSelf: "flex-start", alignItems: "center", justifyContent: "center", padding: SYSTEM_CELL_PAD, backgroundColor: row.dark ? SYSTEM_GROUND.dark : SYSTEM_GROUND.light }}
                        >
                          <CellBoundary>{part}</CellBoundary>
                        </View>
                      );
                    }),
                  )}
                </View>
              ))}
            </View>
          ))
        : null}
      {/* Ready once what was asked for is drawn: the capture waits for this mark, never for a fixed time. */}
      <View testID="canvas-system-ready" collapsable={false} style={{ width: 1, height: 1 }} />
    </ScrollView>
  );
}
