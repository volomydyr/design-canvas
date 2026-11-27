/**
 * design-canvas adapter: an exploration option drawn inside the real screen of a React Native app.
 *
 * A question about a screen that exists names its `slot` in the question map: the element of that screen the options redesign.
 * Two local lines wrap that element in the app's own file, the screen's line itself untouched between them:
 *
 *   <CanvasSlot name="<slug>/<question>" props={{ trips, onCreate }}>{/* design-canvas:local *\/}
 *     <TripsHeader trips={trips} onCreate={onCreate} />
 *   </CanvasSlot>{/* design-canvas:local *\/}
 *
 * No space before either marker. When the element is the outermost of its expression (after `return (`, `=> (` or `? (`), the
 * closing line is `</CanvasSlot> // design-canvas:local` instead. `explore-map.mjs --check` prints the exact two lines for each slot.
 *
 * Which option it draws comes from the canvas's part in the app (`./canvas-native`): the frame's address names it
 * (`?explore=<slug>/<question>/<option>&state=<state>`), through the app channel's `open` or the deep link the app was opened
 * with. That option's state is drawn here with the screen's real props, everything else on the screen as it is, keyed so a new
 * option, state or Open press draws anew. Nothing is added around it (no view, so the screen's layout is the option's own); its
 * mark (`explore-state:<key>:<state>`) is kept by the canvas's part. For every real user, and whenever the address names nothing
 * for this slot, the real element renders and nothing else changes.
 *
 * Mounted by the agent, in the file and at the line the question map's `slot` names, as two lines marked `design-canvas:local` that
 * stay in this working copy and never reach a commit.
 *
 * DELETE THIS FILE WITH: the design-canvas/ folder.
 */
import { Fragment, useEffect, type ReactNode } from "react";

import { OPTIONS } from "../generated/explore";
import { canvasNativeAllowed, markSlot, useCanvasAsked } from "./canvas-native";

export function CanvasSlot({ name, props, children }: { name: string; props?: Record<string, unknown>; children: ReactNode }) {
  const asked = useCanvasAsked();
  const wanted = canvasNativeAllowed() && asked.explore && asked.explore.key.startsWith(`${name}/`) ? asked.explore : null;
  const render = wanted ? OPTIONS[wanted.key]?.states?.[wanted.state] : undefined;
  const mark = wanted && render ? `explore-state:${wanted.key}:${wanted.state}` : null;
  /* The option's mark is on the tree exactly while the option is drawn. */
  useEffect(() => (mark ? markSlot(mark) : undefined), [mark]);
  if (!wanted || !render) return <>{children}</>;
  return <Fragment key={`${wanted.key}:${wanted.state}:${asked.press}`}>{render(props ?? {})}</Fragment>;
}
