"use client";

/**
 * design-canvas core: the canvas switcher, top left. It lists the registry's canvases, grouped by `section`, each with its
 * frame count and, when something there waits for the reviewer's decision, a white dot after its name; the same dot on
 * the button says something waits on another canvas.
 */

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { cn } from "./cn";
import {
  BAR_ITEM,
  BAR_PAD,
  BAR_QUIET,
  ICON_QUIET,
  MOTION_STYLE,
  PANEL_MOTION,
  PANEL_SURFACE,
  ROW,
  SIDE_SURFACE,
  useDismissOnOutside,
  useOpenState,
} from "./canvas-motion";
import { MENU_ROW, SettingsLevel } from "./canvas-settings";
import { IconChevron, IconComponent, IconHome, IconRight, IconSettings } from "./icons";
import { byCanvasOrder, DESIGN_SYSTEM_SLUG } from "./types";

/** What waits on one canvas, by kind. */
export type Waits = { fresh: number; changed: number; comments: number };

/**
 * The switcher's one status mark, set in the line beside a name rather than in a corner. White: blue means new screens only,
 * and this dot stands for new screens, changed screens and comments alike. Only another canvas carries it: the tabs and the
 * devices are views of one canvas, whose review row covers them all.
 */
const WAIT_DOT = "h-1.5 w-1.5 shrink-0 rounded-full bg-white";

/** Whether anything on a canvas waits for the reviewer's decision. */
const waits = (counts: Waits | undefined) =>
  Boolean(counts && (counts.fresh > 0 || counts.changed > 0 || counts.comments > 0));

/**
 * The project's Design System canvas row is the project's, not a feature's: it stays at the top of the list while the canvases
 * scroll under it, a divider below it. The panel's padding is drawn into it, so nothing shows through above it. Its own wrapper
 * also keeps the canvas rows' places in the list.
 */
const withSystemMark = (slug: string, row: React.ReactElement, first: React.ReactNode = null) =>
  slug === DESIGN_SYSTEM_SLUG ? (
    <div
      key={slug}
      data-canvas-new="design-system-canvas"
      className="sticky -top-2 z-10 -mx-2 -mt-2 bg-[hsl(180_15%_5.5%)] px-2 pb-1 pt-2"
    >
      {first}
      {row}
      <span className="mx-3 mt-1 block h-px bg-[rgb(31_35_35)]" />
    </div>
  ) : (
    row
  );

/** A level of the menu fading in where the other stood, with the menu's own motion. */
function LevelFade({ children }: { children: React.ReactNode }) {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const frame = requestAnimationFrame(() => setShown(true));
    return () => cancelAnimationFrame(frame);
  }, []);
  return (
    <div className="transition-opacity motion-reduce:transition-none" style={{ ...MOTION_STYLE, opacity: shown ? 1 : 0 }}>
      {children}
    </div>
  );
}

/** A canvas as the switcher lists it. */
export type SwitcherCanvas = { slug: string; title: string; section: string | null; frames: number | null; order?: number | null; system?: boolean };

/**
 * The canvases in the order the list shows them: the project's one order (`byCanvasOrder`, the home page's too), then kept
 * together by `section`, the canvases without one first and each section where its first canvas falls.
 */
export function switcherOrder<T extends SwitcherCanvas>(canvases: T[]): T[] {
  const sorted = [...canvases].sort((a, b) => byCanvasOrder({ ...a, system: a.system || a.slug === DESIGN_SYSTEM_SLUG }, { ...b, system: b.system || b.slug === DESIGN_SYSTEM_SLUG }));
  const sections = [...new Set(sorted.map((one) => one.section))].sort((a, b) => (a === null ? -1 : b === null ? 1 : 0));
  return sections.flatMap((section) => sorted.filter((one) => one.section === section));
}

/** The menu's items, in order, as the arrow keys move through them. */
const itemsIn = (panel: HTMLElement | null) =>
  panel ? [...panel.querySelectorAll<HTMLElement>("[data-canvas-menu-item]")] : [];

/** A link travelled client-side, so there is no reload flash; modified presses (new tab, window, download) stay the browser's. */
const navigate = (event: React.MouseEvent<HTMLAnchorElement>, go: () => void) => {
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
  event.preventDefault();
  go();
};

export function CanvasSwitcher({
  title,
  canvas,
  siblings: declared,
  waitingIn,
  waitsElsewhere,
  onOpenChange,
  titleMax = null,
}: {
  /** The top of the canvas needs the room: the title is cut to this width, and the tooltip carries it whole. */
  titleMax?: number | null;
  /** Told whenever the list opens or closes. */
  onOpenChange?: (open: boolean) => void;
  /** This canvas's title, on the button. */
  title: string;
  canvas: string;
  siblings: SwitcherCanvas[];
  /** What waits on a canvas, or undefined while it has not been read. */
  waitingIn: (slug: string) => Waits | undefined;
  waitsElsewhere: boolean;
}) {
  const router = useRouter();
  const siblings = useMemo(() => switcherOrder(declared), [declared]);
  /** Whether the list is open; a press outside or Escape closes it. */
  const [switching, setSwitching] = useState(false);
  const switcherRef = useRef<HTMLDivElement | null>(null);
  const [switcherPresent, switcherOpen] = useOpenState(switching);
  const closeSwitcher = useCallback(() => setSwitching(false), []);
  useDismissOnOutside(switching, switcherRef, closeSwitcher);
  useEffect(() => onOpenChange?.(switching), [switching, onOpenChange]);
  /** Which level of the menu shows: the canvases, or the settings in their place. Closing the menu goes back to the first. */
  const [level, setLevel] = useState<"canvases" | "settings">("canvases");
  const panelRef = useRef<HTMLDivElement | null>(null);
  const backRef = useRef<HTMLButtonElement | null>(null);
  const settingsRef = useRef<HTMLButtonElement | null>(null);
  /** Where the focus goes once a level has drawn: the first item, the way back, or the Settings item. */
  const focusNext = useRef<"first" | "back" | "settings" | null>(null);
  useEffect(() => {
    if (!switching) setLevel("canvases");
  }, [switching]);
  useEffect(() => {
    const target = focusNext.current;
    if (!target || !switcherOpen) return;
    focusNext.current = null;
    const node = target === "back" ? backRef.current : target === "settings" ? settingsRef.current : itemsIn(panelRef.current)[0];
    node?.focus();
  }, [level, switcherOpen]);
  const openSettings = useCallback(() => {
    focusNext.current = "back";
    setLevel("settings");
  }, []);
  const backToCanvases = useCallback(() => {
    focusNext.current = "settings";
    setLevel("canvases");
  }, []);
  /* On the settings, Escape goes back to the canvases first; the menu's own dismissal closes it from there. */
  useEffect(() => {
    if (!switching || level !== "settings") return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      backToCanvases();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [switching, level, backToCanvases]);
  /** The arrows move through the items; on the settings Left goes back, on Settings Right opens it. */
  const onPanelKey = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const items = itemsIn(panelRef.current);
    const at = items.indexOf(document.activeElement as HTMLElement);
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : -1;
      items[(at + step + items.length) % items.length]?.focus();
    } else if (event.key === "Home" || event.key === "End") {
      event.preventDefault();
      (event.key === "Home" ? items[0] : items[items.length - 1])?.focus();
    } else if (event.key === "ArrowLeft" && level === "settings") {
      event.preventDefault();
      backToCanvases();
    } else if (event.key === "ArrowRight" && level === "canvases" && document.activeElement === settingsRef.current) {
      event.preventDefault();
      openSettings();
    }
  };
  const allCanvases = (
    <a
      key="all-canvases"
      href="/design-canvas"
      onClick={(event) =>
        navigate(event, () => {
          setSwitching(false);
          router.push("/design-canvas");
        })
      }
      className={cn(ROW, "text-[rgb(182_183_183)] hover:bg-[rgb(27_31_31)] hover:text-white")}
      data-canvas-all-canvases=""
      data-canvas-menu-item=""
    >
      <span className="grid h-4 w-4 shrink-0 place-items-center">
        <IconHome size={16} />
      </span>
      <span className="min-w-0 flex-1 truncate font-medium">All Canvases</span>
    </a>
  );
  return (
    <div
      ref={switcherRef}
      className="absolute left-5 top-[22px] z-[60] max-[759px]:left-3"
      data-canvas-switcher=""
    >
      <div
        className={cn("flex items-center", SIDE_SURFACE)}
        data-canvas-chrome=""
      >
        <button
          type="button"
          aria-expanded={switching}
          title={titleMax !== null ? title : "Switch canvas"}
          onClick={(event) => {
            /* Opened from the keyboard (no pointer), the focus goes into the menu. */
            if (!switching && event.detail === 0) focusNext.current = "first";
            setSwitching((was) => !was);
          }}
          onKeyDown={(event) => {
            if (event.key !== "ArrowDown" || switching) return;
            event.preventDefault();
            focusNext.current = "first";
            setSwitching(true);
          }}
          className={cn(BAR_ITEM, BAR_PAD, BAR_QUIET, "group relative")}
        >
          {/* Truncated anyway: a project can declare a longer title than the copy checker allows. */}
          <span className="max-w-[220px] truncate" style={titleMax !== null ? { maxWidth: titleMax } : undefined}>
            {title}
          </span>
          {/* The status dot right after the name, before the chevron: another canvas waits for the reviewer's decision.
              The open list marks which. */}
          {waitsElsewhere ? (
            <span
              aria-label="Something waiting on another canvas"
              data-canvas-switcher-dot=""
              data-canvas-new="switcher-changes"
              className={WAIT_DOT}
            />
          ) : null}
          <IconChevron
            className={cn(
              ICON_QUIET,
              "motion-reduce:transition-none",
              switching && "rotate-180",
            )}
          />
        </button>
      </div>
      {switcherPresent ? (
        <div
          data-open={switcherOpen}
          style={MOTION_STYLE}
          className={cn(
            "absolute left-0 top-[calc(100%+12px)] max-h-[calc(100vh-140px)] w-[min(320px,calc(100vw-40px))] origin-top-left overflow-y-auto overscroll-contain p-2",
            PANEL_SURFACE,
            PANEL_MOTION,
          )}
          data-canvas-chrome=""
          data-canvas-menu-level={level}
          ref={panelRef}
          role="menu"
          onKeyDown={onPanelKey}
        >
          {level === "settings" ? (
            <LevelFade key="settings">
              <SettingsLevel onBack={backToCanvases} backRef={backRef} />
            </LevelFade>
          ) : (
          <LevelFade key="canvases">
          {/* All Canvases first, a row like the others, held at the top with the Design System's row where there is one. */}
          {siblings.some((one) => one.slug === DESIGN_SYSTEM_SLUG) ? null : allCanvases}
          {/* Grouped by `section` and capped to the window with its own scroll, so a long list of canvases never
              runs off the screen. */}
          {siblings.map((one, index) => [
            one.section && one.section !== siblings[index - 1]?.section ? (
              <div
                key={`section-${one.section}`}
                className="px-3 pb-1 pt-3 text-[0.75rem] font-semibold text-[rgb(121_124_124)] first:pt-1"
              >
                {one.section}
              </div>
            ) : null,
            withSystemMark(one.slug, <a
              key={one.slug}
              href={`/design-canvas/${one.slug}`}
              onClick={(event) =>
                navigate(event, () => {
                  setSwitching(false);
                  if (one.slug !== canvas) router.push(`/design-canvas/${one.slug}`);
                })
              }
              aria-current={one.slug === canvas ? "page" : undefined}
              data-canvas-menu-item=""
              className={cn(
                ROW,
                one.slug === canvas
                  ? "bg-[rgb(31_35_35)] text-white"
                  : "text-[rgb(182_183_183)] hover:bg-[rgb(27_31_31)] hover:text-white",
              )}
            >
              {one.slug === DESIGN_SYSTEM_SLUG ? (
                <span className="grid h-4 w-4 shrink-0 place-items-center">
                  <IconComponent size={16} />
                </span>
              ) : null}
              <span className="min-w-0 flex-1 truncate font-medium">
                {one.title}
                {/* Status only: the dot after the name when something there waits for the reviewer's decision
                    (new or changed screens, notes the agent handed back). The canvas itself says what and where. */}
                {waits(waitingIn(one.slug)) ? (
                  <span
                    aria-label="Waiting for your review"
                    data-canvas-switcher-waiting={one.slug}
                    data-canvas-new="switcher-changes"
                    className={cn(WAIT_DOT, "relative -top-px ml-2 inline-block align-middle")}
                  />
                ) : null}
              </span>
              {/* The count, not a thumbnail strip: the canvas behind this panel is already the picture view. */}
              {one.frames === null ? null : (
                <span className="shrink-0 tabular-nums text-[rgb(138_140_140)]">
                  {one.frames}
                </span>
              )}
            </a>, allCanvases),
          ])}
          {/* Settings at the foot, a row like the others: its list opens in place of the canvases. Held at the bottom while the
              canvases scroll above it, as the top rows are held at the top; the panel's padding is drawn into it. */}
          <div className="sticky -bottom-2 z-10 -mx-2 -mb-2 bg-[hsl(180_15%_5.5%)] px-2 pb-2" data-canvas-settings-foot="">
          <span className="mx-3 my-1.5 block h-px bg-[rgb(32_36_36)]" />
          <button
            ref={settingsRef}
            type="button"
            aria-haspopup="menu"
            className={cn(MENU_ROW, "group")}
            data-canvas-menu-item=""
            data-canvas-settings-open=""
            onClick={openSettings}
          >
            <span className="grid h-4 w-4 shrink-0 place-items-center">
              <IconSettings size={16} />
            </span>
            <span className="min-w-0 flex-1 truncate">Settings</span>
            <span className="grid h-4 w-4 shrink-0 place-items-center">
              <IconRight size={16} />
            </span>
          </button>
          </div>
          </LevelFade>
          )}
        </div>
      ) : null}
    </div>
  );
}
