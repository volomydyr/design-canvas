"use client";

/**
 * design-canvas core: the reviewer's place, kept across a reload of the same browser tab, and the canvas refreshing itself when the
 * agent finished a round.
 *
 *   place    the tab, the device, and the zoom with the world point at the window's middle, per canvas, in the tab's
 *            sessionStorage (`design-canvas:place:<slug>`): written when the page is left or hidden, read once on open. A new
 *            browser tab has none and opens as it always did; storage that is missing or refused is no place. Which of it is used
 *            is the view's call (canvas-view.tsx): a link in the address wins, and a tab, device or point that is gone falls back.
 *   finished when the agent finished a round and the page holds back what it changed (`agent-status.tsx`), a popup at the
 *            bottom left says so and counts down three seconds to the refresh, with Not Now to decline. It shows only while the
 *            reviewer is not busy (`reviewerBusy`), and goes while they are. Declined, nothing stays: the page stays as it was,
 *            a reload by hand shows the work, and the next finished round offers again.
 *   refresh  the refresh is a reload of the page, so the place is kept as a reload keeps it, and the review row starts at its
 *            first item. It shows the canvas's own loading look with one line for at least `REFRESH_MIN_MS`, across the reload
 *            (`markRefresh`, `takeRefresh`), and then says nothing.
 *
 * DELETE WITH: the design-canvas/ folder.
 */

import { useCallback, useEffect, useState } from "react";

import {
  canvasDrawn,
  markRefresh,
  REFRESH_LEAD_MS,
  REFRESH_MAX_MS,
  REFRESH_MIN_MS,
  reviewerBusy,
  setPopupElement,
  useRound,
  useRoundOf,
  useStyleOnce,
  watchActivity,
} from "./agent-status";
import { cn } from "./cn";
import { BAR_ITEM, BAR_MOTION, BAR_PAD, BAR_SOLID, BAR_SURFACE, MOTION_STYLE, useOpenState } from "./canvas-motion";
import { STAGE } from "./canvas-surface";

/** A reviewer's place on one canvas. `cx`, `cy` are the world point at the window's middle; `z` is the zoom. */
export type KeptPlace = { view: string; device: string; cx: number; cy: number; z: number };

const keyOf = (slug: string) => `design-canvas:place:${slug}`;

/** The place kept for this canvas in this browser tab, or null (none, unreadable, or storage refused). */
export function readPlace(slug: string): KeptPlace | null {
  try {
    const kept = JSON.parse(window.sessionStorage.getItem(keyOf(slug)) ?? "null");
    if (!kept || typeof kept.view !== "string" || typeof kept.device !== "string") return null;
    if (![kept.cx, kept.cy, kept.z].every((one) => typeof one === "number" && Number.isFinite(one)) || kept.z <= 0) return null;
    return { view: kept.view, device: kept.device, cx: kept.cx, cy: kept.cy, z: kept.z };
  } catch {
    return null;
  }
}

/** Keep the place; a browser that refuses storage keeps nothing, and the next open is today's. */
export function writePlace(slug: string, place: KeptPlace): void {
  try {
    window.sessionStorage.setItem(keyOf(slug), JSON.stringify(place));
  } catch {
    /* No storage: the reload opens as a new one does. */
  }
}

/** Whether a kept point still lands on what the view draws: inside its laid-out box, with a margin of a window at that zoom. */
export function placeLands(place: Pick<KeptPlace, "cx" | "cy" | "z">, box: { x: number; y: number; w: number; h: number }, view = { w: 1440, h: 900 }): boolean {
  if (box.w <= 0 || box.h <= 0) return false;
  const mx = view.w / 2 / place.z;
  const my = view.h / 2 / place.z;
  return place.cx >= box.x - mx && place.cx <= box.x + box.w + mx && place.cy >= box.y - my && place.cy <= box.y + box.h + my;
}

/** A solid white button under the pointer: the white at 85 percent on the bar, written as the solid grey it draws. */
const SOLID_HOVER = "hover:bg-[rgb(219_219_219)]";
/** The words of the popup and of the refresh. */
export const FINISHED_WORDS = "Claude finished";
export const NOT_NOW_WORDS = "Not Now";
export const REFRESH_LINE = "Loading what Claude changed";
export const refreshingIn = (seconds: number) => `Refreshing in ${seconds}`;
/** The countdown before the refresh, in seconds. */
export const COUNTDOWN_S = 3;
/** How often the popup asks whether the reviewer is busy while it has something to offer. */
const BUSY_CHECK_MS = 200;

/**
 * The popup, at the bottom left, clear of the review row in the middle and the switcher at the top, where the bars' notices sit.
 * Raised above the review row's height on a window too narrow for the two side by side. It rises and fades as the canvas's other
 * bars do. While it shows, it counts down from three; at zero the page refreshes itself.
 */
export function AgentFinishedNotice({
  canvas,
  reload = () => window.location.reload(),
}: {
  canvas: string | null;
  /** The reload itself; a test passes its own. */
  reload?: () => void;
}) {
  const round = useRound(useRoundOf(canvas));
  const offer = Boolean(round?.offer);
  const [safe, setSafe] = useState(false);
  const [left, setLeft] = useState(COUNTDOWN_S);
  const [refreshing, setRefreshing] = useState<number | null>(null);
  /** The pointer rests on the popup or the keyboard's focus is in it: the countdown holds, so Not Now is never taken away. */
  const [paused, setPaused] = useState(false);
  /* A press, a wheel or a key that began before the offer still counts. */
  useEffect(() => watchActivity(), []);
  /* Busy means nothing shows: asked again and again while there is something to offer. */
  useEffect(() => {
    if (!offer || !round || refreshing !== null) {
      setSafe(false);
      return;
    }
    const check = () => setSafe(!reviewerBusy(round.viewBusy));
    check();
    const timer = window.setInterval(check, BUSY_CHECK_MS);
    return () => window.clearInterval(timer);
  }, [offer, round, refreshing]);
  /* The countdown runs only while it shows, from three each time it shows again, and holds while the reviewer is on it. */
  useEffect(() => {
    if (offer && safe && refreshing === null) return;
    setLeft(COUNTDOWN_S);
    setPaused(false);
  }, [offer, safe, refreshing]);
  useEffect(() => {
    if (!offer || !safe || refreshing !== null || paused) return;
    const timer = window.setInterval(() => setLeft((was) => was - 1), 1000);
    return () => window.clearInterval(timer);
  }, [offer, safe, refreshing, paused]);
  useEffect(() => {
    if (left > 0 || !offer || !safe || refreshing !== null || !canvas) return;
    const at = Date.now();
    markRefresh(canvas, at);
    setRefreshing(at);
  }, [left, offer, safe, refreshing, canvas]);
  /* The line shows a moment before the page reloads; the reloaded page goes on with it (`RefreshCover`). */
  useEffect(() => {
    if (refreshing === null) return;
    const timer = window.setTimeout(() => reload(), REFRESH_LEAD_MS);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshing]);
  const shown = offer && safe && refreshing === null && left > 0;
  const [present, open] = useOpenState(shown);
  const popupRef = useCallback((element: HTMLDivElement | null) => setPopupElement(element), []);
  return (
    <>
      {present ? (
        <div
          ref={popupRef}
          data-open={open}
          style={MOTION_STYLE}
          className={cn("fixed bottom-6 left-6 z-[60] flex items-center gap-3 py-2 pl-4 pr-2 max-[1023px]:bottom-[5.5rem]", BAR_SURFACE, BAR_MOTION)}
          role="status"
          data-canvas-chrome=""
          data-canvas-finished=""
          onPointerEnter={() => setPaused(true)}
          onPointerLeave={() => setPaused(false)}
          onFocus={() => setPaused(true)}
          onBlur={() => setPaused(false)}
        >
          <span className="flex flex-col leading-tight">
            <span className="text-[0.8125rem] font-medium text-white">{FINISHED_WORDS}</span>
            <span className="text-[0.75rem] tabular-nums text-[rgb(160_164_164)]" data-canvas-finished-count="">
              {refreshingIn(Math.max(1, left))}
            </span>
          </span>
          {/* The toolbar's solid pill; under the pointer it lightens as the canvas's other solid white buttons do. */}
          <button type="button" className={cn(BAR_ITEM, BAR_PAD, BAR_SOLID, SOLID_HOVER)} onClick={() => round?.decline()} data-canvas-not-now="">
            {NOT_NOW_WORDS}
          </button>
        </div>
      ) : null}
      {refreshing !== null ? <RefreshCover since={refreshing} until="reload" /> : null}
    </>
  );
}

/**
 * The refresh: the canvas's own loading look (three frame outlines lighting in turn, on the stage's ground, in solid greys: the
 * loader's white at 14 percent on the stage, and a quarter of it) with one line, over the
 * whole page. On the page that began it, it stays until the reload; on the reloaded page, until the canvas is drawn again and at
 * least `REFRESH_MIN_MS` have passed since it began, then it leaves as the loader does, and nothing more is said.
 */
export function RefreshCover({ since, until }: { since: number; until: "reload" | "drawn" }) {
  useStyleOnce(
    "design-canvas-refresh",
    "@keyframes canvas-refresh-arrive{0%,100%{border-color:rgb(37 43 44)}45%{border-color:rgb(61 67 68)}}@media (prefers-reduced-motion:reduce){[data-canvas-refresh-frame]{animation:none!important}}",
  );
  const [leaving, setLeaving] = useState(false);
  const [gone, setGone] = useState(false);
  useEffect(() => {
    if (until !== "drawn") return;
    const timer = window.setInterval(() => {
      const passed = Date.now() - since;
      if ((passed >= REFRESH_MIN_MS && canvasDrawn()) || passed >= REFRESH_MAX_MS) {
        window.clearInterval(timer);
        setLeaving(true);
      }
    }, 100);
    return () => window.clearInterval(timer);
  }, [since, until]);
  useEffect(() => {
    if (!leaving) return;
    const timer = window.setTimeout(() => setGone(true), 420);
    return () => window.clearTimeout(timer);
  }, [leaving]);
  if (gone) return null;
  return (
    <div
      className={cn("fixed inset-0 z-[300] grid place-items-center", STAGE)}
      style={{
        opacity: leaving ? 0 : 1,
        filter: leaving ? "blur(14px)" : "blur(0px)",
        transform: leaving ? "scale(1.06)" : "scale(1)",
        transition:
          "opacity 380ms cubic-bezier(0.16, 1, 0.3, 1), filter 380ms cubic-bezier(0.16, 1, 0.3, 1), transform 420ms cubic-bezier(0.16, 1, 0.3, 1)",
        pointerEvents: leaving ? "none" : undefined,
      }}
      role="status"
      data-canvas-refreshing={leaving ? "leaving" : "waiting"}
    >
      <div className="flex flex-col items-center gap-6">
        <div aria-hidden className="flex items-center gap-4">
          {[0, 1, 2].map((at) => (
            <span
              key={at}
              className="h-[68px] w-[100px] rounded-[6px] border border-solid border-[rgb(61_67_68)]"
              data-canvas-refresh-frame=""
              style={{ animation: `canvas-refresh-arrive 1200ms cubic-bezier(0.16, 1, 0.3, 1) ${at * 60}ms infinite` }}
            />
          ))}
        </div>
        <p className="m-0 text-[0.875rem] font-medium text-[rgb(190_196_197)]">{REFRESH_LINE}</p>
      </div>
    </div>
  );
}
