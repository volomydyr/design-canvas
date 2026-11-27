"use client";

/**
 * design-canvas core: hold to see before. On a changed screen or a screen with comments to review (a frame, or a Design System
 * card), a round icon button in the row under it, right after the original-version switch; held (pointer, Space or Enter), the
 * frame shows the picture it had before its last change, and released, the current picture is back. Its name is its hint and
 * its accessible name; the button is drawn by the frame (`HoldBeforeButton` in canvas-frame.tsx), the behavior lives here once.
 *
 *   offered    only when the manifest names an earlier picture for the picture the frame shows now (`shot.previous`, from
 *              `tool/previous-pictures.mjs` through the shots route), never while that frame shows its original screen, on a
 *              frame waiting as changed or carrying a comment to review, and on every frame the latest round changed
 *              (`keptThisRound`) through the whole review of that round: an Approve, a Dismiss or Approve All leaves it in place,
 *              and it leaves every frame of that round once the agent takes work again (a Send), a note still waiting for its
 *              verdict included, or once a later capture replaces the picture. A record kept before the change's time was
 *              recorded keeps the frame's own reasons instead. Then it is always
 *              drawn, so nothing in the row appears, moves or leaves a hole; on every other frame it is absent, never disabled.
 *              The rule lives here and in the shot's data, so every place that draws a frame's foot offers the same action.
 *   hint       closed from a press until the pointer next leaves the frame, so it never covers what is compared.
 *   held       from the press until the press ends anywhere, the pointer leaves the frame or the window, the key is let go, or
 *              the action loses focus. The earlier picture is drawn over the current one at the current picture's scale, from the
 *              top left, so the two line up; a shorter earlier page shows the canvas ground under it, a taller one is cut at the
 *              frame's foot. The frame keeps its size. The comment layer stays above, so a comment's outline stays drawn.
 *
 * DELETE WITH: the design-canvas/ folder.
 */

import { createContext, useCallback, useEffect, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from "react";

import { useAgentStatus, type AgentStatus } from "./agent-status";
import type { CanvasShot } from "./types";

/** The action's hint and accessible name: what it does and that it is held, in a hint's sentence case. */
export const HOLD_LABEL = "Hold to see it before the last change";

/** Where the button is drawn instead of in the row under its picture: review mode gives a place under its picture card. */
export const HoldPlace = createContext<HTMLElement | null>(null);

/** The earlier picture the manifest names for a shot's current picture (`withPrevious` in shots-route.ts). */
export type PreviousPicture = { hash: string; w: number; h: number; scale?: number; at?: string };
export const previousOf = (shot: CanvasShot | null | undefined): PreviousPicture | null => {
  const one = (shot as (CanvasShot & { previous?: PreviousPicture }) | null | undefined)?.previous;
  return one && typeof one.hash === "string" && one.w > 0 && one.h > 0 ? one : null;
};

/**
 * Whether the earlier picture belongs to the latest round: a capture changed the frame (`previous.at`) at or after the moment the
 * agent last took work (`startedAt`: a Send it took, or a round tool's own run). A later Send ends it, and so does the next round's
 * capture of the frame, which moves the record on. An unknown agent state is no work since; a record without the time is not
 * counted, so the frame keeps only its own reasons.
 */
export function keptThisRound(previous: PreviousPicture | null, status: Pick<AgentStatus, "startedAt"> | null): boolean {
  if (!previous?.at || Number.isNaN(Date.parse(previous.at))) return false;
  const began = status?.startedAt ? Date.parse(status.startedAt) : Number.NaN;
  return Number.isNaN(began) || Date.parse(previous.at) >= began;
}

export type HoldBefore = {
  /** The frame has an earlier picture to offer: the action is drawn. */
  offered: boolean;
  /** The earlier picture is showing now. */
  held: boolean;
  /** The action's hint stays closed: from a press until the pointer next leaves the frame, so it never covers what is compared. */
  hintQuiet: boolean;
  /** Spread on the frame's root: leaving it lets go and lets the hint show again on the next hover. */
  frame: {
    onPointerEnter: () => void;
    onPointerLeave: () => void;
  };
  /** Spread on the action's button. */
  button: {
    type: "button";
    onPointerDown: (event: PointerEvent<HTMLButtonElement>) => void;
    onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => void;
    onKeyUp: (event: KeyboardEvent<HTMLButtonElement>) => void;
    onBlur: () => void;
    onClick: (event: { preventDefault: () => void }) => void;
    onContextMenu: (event: { preventDefault: () => void }) => void;
    "aria-pressed": boolean;
    "aria-label": string;
    "data-canvas-hold": string;
    "data-canvas-new": string;
  };
  /** The earlier picture's layer, drawn inside the picture box above the current picture, or null. */
  picture: { src: string; style: CSSProperties; ground: CSSProperties } | null;
};

/**
 * The behavior, once. `eligible` is the frame's own reason now (changed, or comments to review); `away` is true while the frame
 * shows another picture than its own (its original screen). `frameW` is the frame's width on the canvas and `shot` the picture it
 * shows now.
 */
export function useHoldBefore({
  canvas,
  screenId,
  label,
  shot,
  frameW,
  eligible,
  away = false,
  pictured = true,
}: {
  /** False where the caller draws the earlier picture itself (a Design System card swaps its cells): no picture layer, no fetch. */
  pictured?: boolean;
  canvas: string;
  screenId: string;
  label: string;
  shot: CanvasShot | null;
  frameW: number;
  eligible: boolean;
  away?: boolean;
}): HoldBefore {
  const previous = previousOf(shot);
  const status = useAgentStatus(canvas);
  /* A record with its time follows the round alone: a taken Send ends it on every frame of that round, notes still in review
     included. A record without it keeps the frame's own reasons. */
  const offered = Boolean(!away && previous && shot && (previous.at ? keptThisRound(previous, status) : eligible));
  const [held, setHeld] = useState(false);
  const [ready, setReady] = useState<string | null>(null);
  const [hintQuiet, setHintQuiet] = useState(false);
  const src = previous && pictured ? `/api/design-canvas/shots?canvas=${encodeURIComponent(canvas)}&id=${encodeURIComponent(screenId)}&previous=${previous.hash}` : null;
  const release = useCallback(() => setHeld(false), []);

  /* Quiet from the press; leaving the frame lets the hint show again on the next hover. */
  useEffect(() => {
    if (held) setHintQuiet(true);
  }, [held]);

  /* A press ends wherever it ends: outside the frame, outside the window, or with the window losing focus. */
  useEffect(() => {
    if (!held) return;
    const out = (event: Event) => {
      if (event.type === "pointerout" && (event as globalThis.PointerEvent).relatedTarget) return;
      release();
    };
    window.addEventListener("pointerup", release);
    window.addEventListener("pointercancel", release);
    window.addEventListener("blur", release);
    document.addEventListener("pointerout", out);
    document.addEventListener("visibilitychange", release);
    return () => {
      window.removeEventListener("pointerup", release);
      window.removeEventListener("pointercancel", release);
      window.removeEventListener("blur", release);
      document.removeEventListener("pointerout", out);
      document.removeEventListener("visibilitychange", release);
    };
  }, [held, release]);

  /* Nothing to hold any more (the picture moved on, the original is showing): the current picture is back. */
  useEffect(() => {
    if (held && !offered) setHeld(false);
  }, [held, offered]);

  /* Fetched once the action is drawn, so the first press flips at once. */
  useEffect(() => {
    if (!offered || !src || ready === src) return;
    let alive = true;
    const image = new Image();
    image.src = src;
    if (typeof image.decode !== "function") {
      setReady(src);
      return;
    }
    image
      .decode()
      .then(() => alive && setReady(src))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [offered, src, ready]);

  const scale = shot && shot.w > 0 ? frameW / shot.w : 1;
  const holding = held && offered;
  return {
    offered,
    held: holding,
    hintQuiet: hintQuiet || holding,
    frame: {
      onPointerEnter: () => undefined,
      onPointerLeave: () => {
        release();
        setHintQuiet(false);
      },
    },
    button: {
      type: "button",
      onPointerDown: (event) => {
        /* The pan surface would take the press, as with every button on a frame. */
        event.stopPropagation();
        if (event.button !== 0 || !offered) return;
        event.preventDefault();
        setHeld(true);
      },
      onKeyDown: (event) => {
        if (event.key !== " " && event.key !== "Enter") return;
        event.preventDefault();
        if (!event.repeat && offered) setHeld(true);
      },
      onKeyUp: (event) => {
        if (event.key !== " " && event.key !== "Enter") return;
        event.preventDefault();
        release();
      },
      onBlur: release,
      /* A hold is not a click: a press that ends on the action does nothing more. */
      onClick: (event) => event.preventDefault(),
      onContextMenu: (event) => event.preventDefault(),
      "aria-pressed": holding,
      "aria-label": `${HOLD_LABEL}: ${label}`,
      "data-canvas-hold": screenId,
      "data-canvas-new": "hold-before",
    },
    picture:
      holding && src && previous && ready === src
        ? {
            src,
            style: { position: "absolute", left: 0, top: 0, width: Math.round(previous.w * scale), height: Math.round(previous.h * scale), maxWidth: "none" },
            ground: { position: "absolute", inset: 0, overflow: "hidden", background: "var(--canvas-stage, hsl(192 12% 13%))" },
          }
        : null,
  };
}
