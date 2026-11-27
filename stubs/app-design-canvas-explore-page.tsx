"use client";
/**
 * Route stub for an exploration option, at `/design-canvas/explore/<slug>/<question>/<option>?state=<state>`, and for a whole-page
 * option at the same path under the address of the page it stands for (written there by `snap.mjs --explore`). Next's router
 * requires a file here; the options are the project's own files under `design-canvas/project/explore/<slug>/`, made only of the
 * product's real components, and `design-canvas/generated/explore.tsx` lists them (written by `snap.mjs --explore`). Nobody
 * reviews this page: the capture photographs each option in each state the question map names.
 *
 * A client page, because an option renders its states with functions, and functions do not cross from server to client.
 *
 * DELETE WITH: the `design-canvas/` folder.
 */
import { useParams, useSearchParams } from "next/navigation";
import { Suspense } from "react";

import { OPTIONS } from "../../../../../../design-canvas/generated/explore";

function Option() {
  const params = useParams<{ slug: string; question: string; option: string }>();
  const state = useSearchParams().get("state") ?? "";
  const key = `${params.slug}/${params.question}/${params.option}`;
  const option = OPTIONS[key];
  const render = option?.states?.[state];
  if (!render) return <p data-explore-missing={`${key}:${state}`}>No option {key} in state {state || "(none)"}</p>;
  /* An option that draws a part of a page gets room around it. One that composes a whole page (`export const page`) lays out as
     that page does: its wrapper draws no box of its own, so the page's root is the shell's own child, takes the shell's height
     and scrolls inside it. Keyed by its state, so a state switched in place (the capture does) renders anew, keeping nothing of
     the one before. */
  return (
    <div
      key={`${key}:${state}`}
      data-explore-state={`${key}:${state}`}
      style={option.page ? { display: "contents" } : { padding: 32 }}
    >
      {render()}
    </div>
  );
}

export default function DesignCanvasExplorePage() {
  return (
    <Suspense>
      <Option />
    </Suspense>
  );
}
