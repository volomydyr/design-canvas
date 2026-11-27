/**
 * design-canvas adapter: the page slot of a React app outside Next, around the router outlet.
 *
 * A Next app renders a whole-page option on a route of its own; any other React app has no such route, so the option renders here,
 * inside the app's own layout, providers and CSS. Mounted by the agent (or the installer) around the one router outlet that holds
 * the app's pages, as two lines marked `design-canvas:local` that stay in this working copy and never reach a commit:
 *
 *   <CanvasPage>{/* design-canvas:local *\/}
 *   <Outlet />
 *   </CanvasPage>{/* design-canvas:local *\/}
 *
 * It draws an option when the address names one on a page of its own: the option address of today's frames
 * (`/design-canvas/explore/<slug>/<question>/<option>?state=<state>`), or a whole-page option's own page with
 * `?explore=<slug>/<question>/<option>&state=<state>`. An option drawn inside a screen is the screen's `CanvasSlot`'s, never this
 * one's. It also draws the Design System specimen (`design-canvas/core/system-specimen.tsx`, with the sets of
 * `design-canvas/project/system.tsx`) when the address asks for it, `?design-canvas-system=<set>,<set>`, so each part renders
 * with the app's own providers and CSS. For every real user, and whenever the address names nothing for it, the outlet renders
 * and nothing else changes.
 *
 * DELETE THIS FILE WITH: the design-canvas/ folder.
 */

import { useEffect, useState, type ReactNode } from "react";

import { specimenIdsOf } from "../core/system";
import { SystemSpecimen } from "../core/system-specimen";
import { OPTIONS } from "../generated/explore";
/* By its extension: a React app outside Next keeps the runtime's states.js beside states.ts, and its bundler resolves ".js" first. */
import { canvasPinsAllowed } from "./states.ts";
import { SYSTEM } from "./system";

/* The query parameters an option's frame carries, and the address of an option on a page of its own. */
const OPTION_PARAM = "explore";
const STATE_PARAM = "state";
const OPTION_PATH = /\/design-canvas\/explore\/([^/?#]+)\/([^/?#]+)\/([^/?#]+)\/?$/;

type Asked = { key: string; state: string; alone: boolean };

/** The option this address names for the page slot, or null. A hash router's address keeps its path and query after `#`. */
function askedOf(location: Location): Asked | null {
  const hash = location.hash.startsWith("#/") ? location.hash.slice(1) : "";
  const query = location.search || (hash.includes("?") ? hash.slice(hash.indexOf("?")) : "");
  const params = new URLSearchParams(query);
  const state = params.get(STATE_PARAM) ?? "";
  const path = OPTION_PATH.exec(location.pathname) ?? OPTION_PATH.exec(hash.split("?")[0]);
  if (path) return { key: `${path[1]}/${path[2]}/${path[3]}`, state, alone: true };
  const key = params.get(OPTION_PARAM);
  return key && OPTIONS[key]?.page ? { key, state, alone: true } : null;
}

export function CanvasPage({ children }: { children?: ReactNode }) {
  const [asked, setAsked] = useState<Asked | null>(null);
  /* The sets the address asks the specimen for, or null for none. */
  const [specimen, setSpecimen] = useState<string | null>(null);
  /* Read after mount, so the first render is the real page and nothing mismatches on hydration. */
  useEffect(() => {
    if (!canvasPinsAllowed()) return;
    const ids = specimenIdsOf(window.location);
    if (ids !== null) setSpecimen(ids);
    else setAsked(askedOf(window.location));
  }, []);
  if (specimen !== null) return <SystemSpecimen system={SYSTEM} ids={specimen} />;
  if (!asked) return <>{children}</>;
  const option = OPTIONS[asked.key];
  const render = option?.states?.[asked.state];
  if (!render) return <p data-explore-missing={`${asked.key}:${asked.state}`}>No option {asked.key} in state {asked.state || "(none)"}</p>;
  /* As the Next option page: a part of a page gets room around it, a whole page lays out as that page does. */
  return (
    <div key={`${asked.key}:${asked.state}`} data-explore-state={`${asked.key}:${asked.state}`} style={option.page ? { display: "contents" } : { padding: 32 }}>
      {render()}
    </div>
  );
}
