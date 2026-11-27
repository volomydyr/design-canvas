"use client";

/**
 * design-canvas core: the Design System canvas's side list. Under the canvas list, on this canvas only: a field that filters the
 * list, then every group with its count and its parts, in the canvas's order. A part pressed is fitted to and flashed the way a
 * screen's part chip does it; Enter in the field opens the first match. A side-panel icon beside the field hides the list, and the
 * same icon at the same spot on screen brings it back (its pill is placed so the icon lands where the hidden list had it); nothing
 * about it is remembered. Whether it shows is the canvas's (`shown`), which puts the canvas search back in the zoom bar while the
 * list is hidden. While the review row shows at the bottom (`aboveRow`), the list ends above it.
 *
 * Foundations, Components and each group fold and unfold by pressing their row. Both parts start open and every group folded;
 * while words are typed, every matching group shows open; the group of the focused part (`focused`) opens. Folds are kept per
 * browser (`FOLDS_KEY`).
 */

import { useEffect, useState } from "react";

import { cn } from "./cn";
import { BAR_ITEM, BAR_SQUARE, BAR_SURFACE, FOCUS_RING, MOTION_STYLE, PANEL_MOTION, PANEL_SURFACE, useOpenState } from "./canvas-motion";
import { CanvasTooltip } from "./canvas-tooltip";
import { IconChevron, IconSearch, IconSidePanel } from "./icons";
import type { SystemLayout } from "./system";

/** The list's right edge in window pixels: its `left-5` plus its `w-[280px]`. */
export const OUTLINE_RIGHT = 300;

/** The panel surface a step lighter, so the list never reads as the canvas list open above it. */
const OUTLINE_SURFACE = PANEL_SURFACE.replace("bg-[hsl(180_15%_5.5%)]", "bg-[hsl(180_9%_10%)]");

/** Where the list's folds are kept, per browser: each row's key to whether it is folded. */
export const FOLDS_KEY = "design-canvas:outline-folds";

type Folds = Record<string, boolean>;

function readFolds(): Folds {
  try {
    const raw = window.localStorage.getItem(FOLDS_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return Object.fromEntries(Object.entries(parsed).filter(([, folded]) => typeof folded === "boolean")) as Folds;
  } catch {
    return {};
  }
}

function writeFolds(folds: Folds) {
  try {
    window.localStorage.setItem(FOLDS_KEY, JSON.stringify(folds));
  } catch {
    /* Storage blocked or full: the folds last for this visit only. */
  }
}

const bandKey = (band: string) => `band:${band}`;

/** The row's chevron: pointing down while open, turned to point right while folded. */
function FoldChevron({ folded }: { folded: boolean }) {
  return <IconChevron size={14} className={cn("transition-transform duration-150 motion-reduce:transition-none", folded && "-rotate-90")} />;
}

/** Words compared without case or accents, runs of spaces as one. */
const plain = (text: string) =>
  text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();

/** The groups whose parts match the words typed, each keeping only its matching parts; all of them when nothing is typed. */
export function filterOutline(layout: SystemLayout, query: string) {
  const wanted = plain(query);
  return layout.sections
    .map((section) => ({ ...section, sets: wanted ? section.sets.filter((set) => plain(set.name).includes(wanted)) : section.sets }))
    .filter((section) => section.sets.length > 0);
}

export function SystemOutline({
  layout,
  onPart,
  shown,
  onShown,
  aboveRow = false,
  away = false,
  focused = null,
}: {
  layout: SystemLayout;
  /** A part pressed: fit the canvas to its card. */
  onPart: (setId: string) => void;
  shown: boolean;
  onShown: (shown: boolean) => void;
  /** Whether the review row (or the undo bar in its place) shows at the bottom of the window. */
  aboveRow?: boolean;
  /** The canvas list is open in the same corner: the list steps out of its way and returns as it was once it closes. */
  away?: boolean;
  /** The part the canvas is focused on, when known: its group shows open. */
  focused?: string | null;
}) {
  const [query, setQuery] = useState("");
  const sections = filterOutline(layout, query);
  const searching = plain(query) !== "";
  /* Kept folds; folds pressed while searching last only for that search. */
  const [folds, setFolds] = useState<Folds>(readFolds);
  const [searchFolds, setSearchFolds] = useState<Folds>({});
  useEffect(() => {
    if (!searching) setSearchFolds({});
  }, [searching]);
  const isFolded = (key: string, byDefault: boolean) => (searching ? searchFolds[key] ?? false : folds[key] ?? byDefault);
  const toggle = (key: string, byDefault: boolean) => {
    const next = !isFolded(key, byDefault);
    if (searching) setSearchFolds((was) => ({ ...was, [key]: next }));
    else
      setFolds((was) => {
        const kept = { ...was, [key]: next };
        writeFolds(kept);
        return kept;
      });
  };
  useEffect(() => {
    if (!focused) return;
    const home = layout.sections.find((section) => section.sets.some((one) => one.id === focused));
    if (!home) return;
    setFolds((was) => {
      const keys = [bandKey(home.band ?? "components"), home.id];
      if (keys.every((key) => was[key] === false)) return was;
      const kept = { ...was, ...Object.fromEntries(keys.map((key) => [key, false])) };
      writeFolds(kept);
      return kept;
    });
  }, [focused, layout]);
  /* Opens and closes as the canvas list does: mounted through its own exit, fading and rising (`useOpenState`, PANEL_MOTION). */
  const [present, open] = useOpenState(shown && !away);
  return (
    <>
      {shown || away ? null : (
        /* Where the shown list starts: under the canvas list, on its left edge. */
        <div className={cn("absolute left-5 top-[82px] z-[59] flex", BAR_SURFACE)} data-canvas-chrome="" data-canvas-new="system-outline">
          <CanvasTooltip
            mark={0}
            compact
            part="system-outline"
            label={
              <button
                type="button"
                aria-label="Show the parts list"
                className={cn(BAR_ITEM, BAR_SQUARE, "text-[rgb(156_163_175)] hover:bg-[rgb(31_35_35)] hover:text-white")}
                onClick={() => onShown(true)}
                data-canvas-outline-show=""
              >
                <IconSidePanel />
              </button>
            }
          >
            Show the parts list
          </CanvasTooltip>
        </div>
      )}
      {present ? (
    <nav
      aria-label="Design System parts"
      data-open={open}
      style={MOTION_STYLE}
      className={cn(
        "absolute left-5 top-[82px] z-[59] flex w-[280px] origin-top-left flex-col",
        /* The review row is 44px tall, 24px off the bottom; the list then ends 16px above it, its gap under the canvas list. */
        aboveRow ? "max-h-[calc(100vh-168px)]" : "max-h-[calc(100vh-108px)]",
        OUTLINE_SURFACE,
        PANEL_MOTION,
      )}
      data-canvas-chrome=""
      data-canvas-outline=""
      data-canvas-new="system-outline"
    >
      <div className="flex items-center gap-2 px-4 pb-2 pt-3">
        {/* Icons take a solid grey, never white with lowered opacity: overlapping strokes would show lighter. */}
        <IconSearch className="shrink-0 text-[rgb(156_163_175)]" />
        <input
          type="text"
          enterKeyHint="search"
          aria-label="Find a part"
          placeholder="Find a part"
          autoComplete="off"
          spellCheck={false}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            const first = sections[0]?.sets[0];
            if (event.key === "Enter" && first) onPart(first.id);
            else if (event.key === "Escape") setQuery("");
            else return;
            event.preventDefault();
          }}
          className="min-w-0 flex-1 bg-transparent text-[0.8125rem] font-medium text-white outline-none placeholder:text-[rgb(115_119_119)]"
          data-canvas-outline-search=""
        />
        <CanvasTooltip
          mark={0}
          compact
          part="system-outline"
          className="-mr-2 shrink-0"
          label={
            <button
              type="button"
              aria-label="Hide the parts list"
              onClick={() => onShown(false)}
              className={cn("flex h-8 w-8 items-center justify-center rounded-full text-[rgb(156_163_175)] transition-colors hover:bg-[rgb(42_46_46)] hover:text-white", FOCUS_RING)}
              data-canvas-outline-hide=""
            >
              <IconSidePanel />
            </button>
          }
        >
          Hide the parts list
        </CanvasTooltip>
      </div>
      <span className="mx-4 block h-px bg-[rgb(42_46_46)]" />
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 py-2">
        {sections.length === 0 ? (
          <p className="px-3 py-2 text-[0.8125rem] text-[rgb(152_154_154)]" role="status" data-canvas-outline-empty="">
            No parts match
          </p>
        ) : null}
        {(["foundations", "components"] as const).map((band) => {
          const inBand = sections.filter((section) => (section.band ?? "components") === band);
          if (inBand.length === 0) return null;
          /* The document's two parts, named once each, only when the list holds both; only a named part folds. */
          const titled = sections.some((section) => (section.band ?? "components") !== band);
          const bandFolded = titled && isFolded(bandKey(band), false);
          return (
            <div key={band} data-canvas-outline-band={band}>
              {titled ? (
                <button
                  type="button"
                  aria-expanded={!bandFolded}
                  onClick={() => toggle(bandKey(band), false)}
                  className={cn("flex w-full items-center gap-2 rounded-xl px-3 pb-1 pt-2 text-left text-[0.8125rem] font-semibold text-white transition-colors hover:bg-[rgb(38_42_42)]", FOCUS_RING)}
                  data-canvas-outline-band-title=""
                >
                  <span className="min-w-0 flex-1 truncate">{band === "foundations" ? "Foundations" : "Components"}</span>
                  <FoldChevron folded={bandFolded} />
                </button>
              ) : null}
              {bandFolded ? null : inBand.map((section) =>
                /* One item is not a group: it stands alone as one entry, named by its kind on Foundations, no header, no count. */
                section.sets.length === 1 && layout.sections.find((one) => one.id === section.id)?.sets.length === 1 ? (
                  <button
                    key={section.id}
                    type="button"
                    onClick={() => onPart(section.sets[0].id)}
                    className={cn("block w-full truncate rounded-xl px-3 py-1.5 text-left text-[0.8125rem] text-[rgb(185_187_187)] transition-colors hover:bg-[rgb(38_42_42)] hover:text-white", FOCUS_RING)}
                    data-canvas-outline-part={section.sets[0].id}
                  >
                    {band === "foundations" ? section.title : section.sets[0].name}
                  </button>
                ) : (
                  <div key={section.id} className={isFolded(section.id, true) ? undefined : "pb-2"}>
                    <button
                      type="button"
                      aria-expanded={!isFolded(section.id, true)}
                      onClick={() => toggle(section.id, true)}
                      className={cn("flex w-full items-center gap-2 rounded-xl px-3 pb-1 pt-2 text-left text-[0.75rem] font-semibold text-[rgb(129_132_132)] transition-colors hover:bg-[rgb(38_42_42)] hover:text-white", FOCUS_RING)}
                      data-canvas-outline-group={section.id}
                    >
                      <span className="min-w-0 flex-1 truncate">{section.title}</span>
                      <span className="shrink-0 tabular-nums">{section.sets.length}</span>
                      <FoldChevron folded={isFolded(section.id, true)} />
                    </button>
                    {isFolded(section.id, true) ? null : section.sets.map((set) => (
                      <button
                        key={set.id}
                        type="button"
                        onClick={() => onPart(set.id)}
                        className={cn("block w-full truncate rounded-xl py-1.5 pl-6 pr-3 text-left text-[0.8125rem] text-[rgb(185_187_187)] transition-colors hover:bg-[rgb(38_42_42)] hover:text-white", FOCUS_RING)}
                        data-canvas-outline-part={set.id}
                      >
                        {set.name}
                      </button>
                    ))}
                  </div>
                ),
              )}
            </div>
          );
        })}
      </div>
    </nav>
      ) : null}
    </>
  );
}
