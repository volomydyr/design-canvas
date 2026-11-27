"use client";

/**
 * design-canvas core: the edges between frames, each labeled with its press or condition; edges that leave
 * the happy path are dashed so the spine of the journey still reads.
 *
 * Drawn inside the world container, so one transform keeps every edge attached to its frames at any pan and
 * zoom. Labels are world-sized; only the stroke width comes through `--canvas-edge-width`, so it never thins to
 * nothing when zoomed out. One SVG per diagram, sized to it through a `viewBox`, paints faster than one for the canvas.
 */

import type { LaidOutEdge, LaidOutGroup } from "./graph-layout";
import { Findable } from "./canvas-search";
import { cn } from "./cn";

/** The dash pattern is in world units and scales with the stroke, so a dash never becomes a dot. */
const BRANCH_DASH = "9 7";
/** How far outside its own box a diagram's edges may reach: back edges arc below the bottom row. */
const OVERSHOOT = 420;
/** In world pixels, matching the frame captions: an edge label is canvas furniture, not screen furniture. */
const LABEL_SIZE = 26;
/**
 * The highlight accent, for where a press happens and where a screen differs: violet, a color nothing else on the canvas uses,
 * because blue, green, red and orange already mean the review queue, an answered pin, a failure and a changed screen.
 */
export const ORIGIN_ACCENT = "hsl(262 83% 66%)";
/**
 * A selected arrow's label: the accent's hue, three points darker, the first whole step at which its white text reads at 4.5 to 1
 * (4.6; the accent itself gives 4.0). Only this fill is darker: the line, the ring and the other labels keep their colors.
 */
export const ORIGIN_ACCENT_LABEL = "hsl(262 83% 63%)";

function toneOf(edge: LaidOutEdge): { color: string; dash?: string } {
  if (edge.kind === "branch" || edge.longWay)
    return { color: "var(--canvas-edge-branch, rgb(103 107 109))", dash: BRANCH_DASH };
  return { color: "var(--canvas-edge, rgb(115 119 119))" };
}

/**
 * Each edge's key in the one selection the flows share, in `edges` order: `from->to`, and `from->to#2` onward for a later edge
 * joining the same two frames, so two controls that open one screen are still two arrows to choose between.
 */
export function flowKeys(edges: Array<{ from: string; to: string }>): string[] {
  const seen = new Map<string, number>();
  return edges.map((edge) => {
    const pair = `${edge.from}->${edge.to}`;
    const count = (seen.get(pair) ?? 0) + 1;
    seen.set(pair, count);
    return count === 1 ? pair : `${pair}#${count}`;
  });
}

/** The two frames a flow key joins. */
export function flowEnds(key: string): { from: string; to: string } | null {
  const [from, to] = key.replace(/#\d+$/, "").split("->");
  return from && to ? { from, to } : null;
}

/**
 * How wide an arrow takes a press, in world units: about 18 screen pixels at any zoom, so a two-pixel line is easy to hit,
 * and never more than 90, so a canvas pulled far back does not turn the gaps between frames into one wide arrow.
 */
const HIT_WIDTH = "min(calc(18px * var(--canvas-inv-zoom, 1)), 90px)";

/** How far back a part of the canvas steps while one press is in focus (`focus`). */
export const DIM = 0.18;
/** The step back and forth of the focus, quick enough to read as a response to the click. */
export const DIM_TRANSITION = "opacity 180ms cubic-bezier(0.22, 1, 0.36, 1)";

export function CanvasEdgeLayer({
  groups,
  showOrigins = false,
  focus = null,
  pressable = false,
  onSelect,
  onFocusLabel,
}: {
  groups: LaidOutGroup[];
  /**
   * The interaction-origin mode, off by default: an edge whose origin the capture measured is drawn in the origin
   * accent from its highlight's border (`dOrigin`), so the line connects the highlight to the next screen.
   */
  showOrigins?: boolean;
  /** The press in focus (`flowKeys`): every other edge and its label steps back, and its own label fills with the accent. */
  focus?: string | null;
  /**
   * The labels take presses (off while a comment is being drawn). A pointer press is read by canvas-view.tsx, since the canvas
   * surface takes the pointer itself; a label reached by the keyboard selects through `onSelect`.
   */
  pressable?: boolean;
  onSelect?: (key: string) => void;
  /** A label reached by the keyboard, with its place in the world, so the view can bring it on screen. */
  onFocusLabel?: (at: { x: number; y: number }) => void;
}) {
  const keysOf = new Map(groups.map((group) => [group.id, flowKeys(group.edges)]));
  const dimmed = (key: string) => Boolean(focus) && key !== focus;
  return (
    <>
      {groups.map((group) =>
        group.edges.length === 0 ? null : (
          <svg
            key={group.id}
            className="pointer-events-none absolute overflow-visible"
            style={{
              left: group.box.x,
              top: group.box.y,
              width: group.box.w + OVERSHOOT,
              height: group.box.h + OVERSHOOT,
            }}
            viewBox={`${group.box.x} ${group.box.y} ${group.box.w + OVERSHOOT} ${group.box.h + OVERSHOOT}`}
            aria-hidden
            data-canvas-zoom-vars=""
          >
            <defs>
              {/* Sized from the stroke width, which is itself capped, so the head keeps its proportion to
                  the line at every zoom instead of swelling when the canvas is pulled back. */}
              <marker
                id={`design-canvas-arrow-${group.id}`}
                viewBox="0 0 10 10"
                refX="8"
                refY="5"
                markerWidth="4"
                markerHeight="4"
                orient="auto-start-reverse"
              >
                <path d="M 0 0 L 10 5 L 0 10 z" fill="var(--canvas-edge-head, rgb(160 164 164))" />
              </marker>
            </defs>
            {group.edges.map((edge, index) => {
              const tone = toneOf(edge);
              const anchored = showOrigins && Boolean(edge.dOrigin);
              const key = keysOf.get(group.id)![index];
              return (
                <path
                  key={`${edge.from}-${edge.to}-${index}`}
                  d={anchored ? edge.dOrigin : edge.d}
                  fill="none"
                  /* An anchored edge speaks the origin accent end to end, so the eye can follow one
                     violet line from the pressed control to the screen it opens. */
                  stroke={anchored ? "rgb(139 92 221)" : tone.color}
                  strokeDasharray={tone.dash}
                  strokeLinecap="round"
                  markerEnd={`url(#design-canvas-arrow-${group.id})`}
                  style={{ strokeWidth: "var(--canvas-edge-width, 2px)", opacity: dimmed(key) ? DIM : 1, transition: DIM_TRANSITION }}
                  data-canvas-edge={`${edge.from}->${edge.to}`}
                  data-canvas-edge-selected={focus === key ? "" : undefined}
                  data-canvas-edge-kind={edge.kind ?? "step"}
                  data-canvas-edge-anchored={anchored ? "true" : undefined}
                />
              );
            })}
          </svg>
        ),
      )}

      {/* The labels are HTML rather than SVG text so each can be a padded pill centered on the curve's midpoint. */}
      {groups.flatMap((group) =>
        group.edges.map((edge, index) => {
          if (!edge.label) return null;
          const key = keysOf.get(group.id)![index];
          const selected = focus === key;
          const select = () => onSelect?.(key);
          return (
            <span
              key={`label-${group.id}-${edge.from}-${edge.to}-${index}`}
              /**
               * Opaque and dark like the canvas, for contrast on any ground: the stage's lifted surface with a hairline
               * and white text. A literal, not a project token, so the canvas looks the same in every project. Selected, it fills
               * with the highlight's violet (`ORIGIN_ACCENT_LABEL`), the hairline too, so its size and shape stay exactly as they were.
               */
              className={cn(
                "absolute whitespace-nowrap rounded-full border font-medium text-white",
                selected ? "border-transparent" : "border-[rgb(61_67_68)] bg-[hsl(192_12%_13%)]",
                pressable
                  ? "pointer-events-auto cursor-pointer focus-visible:outline focus-visible:outline-white focus-visible:[outline-offset:calc(3px*var(--canvas-inv-zoom,1))] focus-visible:[outline-width:calc(2px*var(--canvas-inv-zoom,1))]"
                  : "pointer-events-none",
              )}
              /* A span, not a button, so the label keeps its box; the role, name and keys make it one. */
              role={pressable ? "button" : undefined}
              tabIndex={pressable ? 0 : undefined}
              aria-pressed={pressable ? selected : undefined}
              aria-label={pressable ? `Highlight ${edge.label}` : undefined}
              onKeyDown={
                pressable
                  ? (event) => {
                      if (event.key !== "Enter" && event.key !== " ") return;
                      event.preventDefault();
                      select();
                    }
                  : undefined
              }
              /* A click with no pointer behind it (`detail` 0) is assistive technology pressing the button; a pointer's press is read by the view. */
              onClick={pressable ? (event) => event.detail === 0 && select() : undefined}
              onFocus={
                pressable
                  ? () =>
                      onFocusLabel?.({
                        x: showOrigins ? (edge.mxOrigin ?? edge.mx) : edge.mx,
                        y: showOrigins ? (edge.myOrigin ?? edge.my) : edge.my,
                      })
                  : undefined
              }
              style={{
                /* The mode's own label positions, so a pill stays on its re-anchored line. */
                left: showOrigins ? (edge.mxOrigin ?? edge.mx) : edge.mx,
                top: showOrigins ? (edge.myOrigin ?? edge.my) : edge.my,
                /* World-sized like every other text on the canvas, so it scales with the surface. */
                fontSize: LABEL_SIZE,
                lineHeight: 1.3,
                padding: "5px 12px",
                transform: "translate(-50%, -50%)",
                opacity: dimmed(key) ? DIM : 1,
                transition: DIM_TRANSITION,
                ...(selected ? { background: ORIGIN_ACCENT_LABEL } : {}),
              }}
              data-canvas-edge-label={`${edge.from}->${edge.to}`}
              data-canvas-flow={pressable ? key : undefined}
              data-canvas-edge-selected={selected ? "" : undefined}
            >
              <Findable id={`edge:${group.id}/${index}`} text={edge.label} />
            </span>
          );
        }),
      )}
    </>
  );
}

/**
 * The press areas of the arrows: each line again, invisible and wide (`HIT_WIDTH`), so a thin line is easy to hit. Drawn under the
 * frames, so a frame, its buttons and the pins on it keep every press that lands on them, and only the open canvas around a line
 * takes it; a drag that starts here still pans, because the press goes on to the canvas surface. Mounted only while flows can
 * be selected (not while a comment is being drawn).
 */
export function CanvasEdgeHitLayer({ groups, showOrigins = false }: { groups: LaidOutGroup[]; showOrigins?: boolean }) {
  return (
    <>
      {groups.map((group) => {
        if (group.edges.length === 0) return null;
        const keys = flowKeys(group.edges);
        return (
          <svg
            key={`hit-${group.id}`}
            className="pointer-events-none absolute overflow-visible"
            style={{
              left: group.box.x,
              top: group.box.y,
              width: group.box.w + OVERSHOOT,
              height: group.box.h + OVERSHOOT,
            }}
            viewBox={`${group.box.x} ${group.box.y} ${group.box.w + OVERSHOOT} ${group.box.h + OVERSHOOT}`}
            aria-hidden
            data-canvas-zoom-vars=""
          >
            {group.edges.map((edge, index) => (
              <path
                key={`hit-${edge.from}-${edge.to}-${index}`}
                d={showOrigins && edge.dOrigin ? edge.dOrigin : edge.d}
                fill="none"
                stroke="transparent"
                strokeLinecap="round"
                className="cursor-pointer"
                style={{ strokeWidth: HIT_WIDTH, pointerEvents: "stroke" }}
                data-canvas-flow={keys[index]}
                data-canvas-edge-hit=""
              />
            ))}
          </svg>
        );
      })}
    </>
  );
}
