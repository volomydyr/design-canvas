"use client";

/**
 * design-canvas adapter: an exploration option drawn inside the real screen.
 *
 * A question about a screen that exists names its `slot` in the question map: the element of that screen the options redesign.
 * Two local lines wrap that element in the app's own file, the screen's line itself untouched between them:
 *
 *   <CanvasSlot name="<slug>/<question>" props={{ trips, onCreate }}>{/* design-canvas:local *\/}
 *     <TripsHeader trips={trips} onCreate={onCreate} />
 *   </CanvasSlot>{/* design-canvas:local *\/}
 *
 * No space before either marker (a space is drawn on the screen). When the element is the outermost of its expression (after
 * `return (`, `=> (` or `? (`), the closing line is `</CanvasSlot> // design-canvas:local` instead. `explore-map.mjs --check`
 * prints the exact two lines for each slot.
 *
 * On a canvas frame whose address names one of the slot's options (`?explore=<slug>/<question>/<option>&state=<state>`), that option's
 * state is drawn here with the screen's real props, everything else on the screen as it is. For every real user, and whenever the
 * address names nothing for this slot, the real element renders and nothing else changes.
 *
 * Mounted by the agent, in the file and at the line the question map's `slot` names, as two lines marked `design-canvas:local` that
 * stay in this working copy and never reach a commit.
 *
 * DELETE THIS FILE WITH: the design-canvas/ folder.
 */

import { useEffect, useState, type ReactNode } from "react";

import { OPTIONS } from "../generated/explore";
import { canvasPinsAllowed } from "./states";

/* The query parameters a slotted option's frame carries: which option, and which of its states. */
const OPTION_PARAM = "explore";
const STATE_PARAM = "state";

export function CanvasSlot({ name, props, children }: { name: string; props?: Record<string, unknown>; children: ReactNode }) {
  const [asked, setAsked] = useState<{ key: string; state: string } | null>(null);
  /* Read after mount, so the server and the first client render are the real screen and nothing mismatches on hydration. */
  useEffect(() => {
    if (!canvasPinsAllowed()) return;
    const params = new URLSearchParams(window.location.search);
    const key = params.get(OPTION_PARAM);
    const state = params.get(STATE_PARAM);
    setAsked(key && state && key.startsWith(`${name}/`) ? { key, state } : null);
  }, [name]);
  const render = asked ? OPTIONS[asked.key]?.states?.[asked.state] : undefined;
  if (!asked || !render) return <>{children}</>;
  return (
    <div key={`${asked.key}:${asked.state}`} data-explore-state={`${asked.key}:${asked.state}`} style={{ display: "contents" }}>
      {render(props ?? {})}
    </div>
  );
}
