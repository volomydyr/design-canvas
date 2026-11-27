"use client";

/**
 * design-canvas core: the interaction-origin highlights. Per outgoing edge, a ring on the source frame shows
 * where the press lives: the rectangle the capture measured for `CanvasEdge.origin` (`LaidOutEdge.originBox`),
 * never an estimate. With the mode on, the edge starts at the ring (`dOrigin`) in the same accent.
 *
 * The layer rests off, since several rings per frame is a lot of ink. It sits inside the world container like
 * the edges, so a ring never detaches from its control at any pan or zoom.
 */

import { DIM, DIM_TRANSITION, flowKeys, ORIGIN_ACCENT } from "./canvas-edges";
import type { LaidOutGroup } from "./graph-layout";

/**
 * A ring is pressed to focus its press, as its arrow's line and label are: the two screens it joins stay, the rest of the flow
 * steps back until the same press again or a click elsewhere (canvas-view.tsx reads the ring under the pointer, because the canvas
 * surface takes the pointer itself). `focus` is the press in focus (`flowKeys`); `pressable` is off while a comment is being drawn,
 * so a ring never takes the drag that draws one.
 */
export function CanvasOriginLayer({
  groups,
  focus = null,
  pressable = false,
}: {
  groups: LaidOutGroup[];
  focus?: string | null;
  pressable?: boolean;
}) {
  return (
    <>
      {groups.flatMap((group) => {
        const keys = flowKeys(group.edges);
        return group.edges.map((edge, index) => {
          if (!edge.originBox) return null;
          const box = edge.originBox;
          return (
            <div
              key={`origin-${group.id}-${edge.from}-${edge.to}-${index}`}
              className={pressable ? "pointer-events-auto absolute cursor-pointer rounded-[6px]" : "pointer-events-none absolute rounded-[6px]"}
              style={{
                left: box.x,
                top: box.y,
                width: box.w,
                height: box.h,
                border: `3px solid ${ORIGIN_ACCENT}`,
                background: "hsl(262 83% 66% / 0.16)",
                opacity: focus && focus !== keys[index] ? DIM : 1,
                transition: DIM_TRANSITION,
              }}
              data-canvas-origin={`${edge.from}->${edge.to}`}
              data-canvas-origin-spec={edge.origin}
              data-canvas-flow={pressable ? keys[index] : undefined}
            />
          );
        });
      })}
    </>
  );
}
