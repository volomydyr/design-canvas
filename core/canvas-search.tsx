"use client";

/**
 * design-canvas core: find on the canvas. The magnifier in the zoom bar, and the one field it opens under the bar.
 *
 * The field finds text the open tab draws, as a browser's find does on a page (see `search.ts`); that text marks each match
 * behind its letters (`Findable`), and the view brings the current one into view. The arrows or Enter go to the next match, the up arrow or
 * Shift and Enter to the previous; Escape, the close button, the magnifier or the shortcut again clears and closes. Cmd or
 * Ctrl with F or K opens it from anywhere on the canvas page, in place of the browser's own find.
 */

import { createContext, type ReactNode, useCallback, useContext, useEffect, useRef } from "react";
import { flushSync } from "react-dom";

import { cn } from "./cn";
import { BAR_ITEM, BAR_QUIET_ICON, BAR_SQUARE, BAR_TAB_ON, MOTION_STYLE, PANEL_MOTION, useOpenState } from "./canvas-motion";
import { IconChevron, IconClose, IconSearch } from "./icons";
import { findInText } from "./search";

/**
 * What the drawn text needs to mark itself: the words in the field ("" while closed) and the current match's key. The marks
 * are rendered from this state, so no mark outlives the words that made it.
 */
export const FindContext = createContext<{ query: string; current: string | null }>({ query: "", current: null });

/**
 * In the press highlights' orange, where to look: every match in orange letters on an orange tint, and the current one in
 * the toolbar's ink on solid orange.
 */
const MATCH = { color: "hsl(28 95% 55%)", backgroundColor: "var(--canvas-match, rgb(81 65 48))" } as const;
const CURRENT = { color: "hsl(180 15% 5.5%)", backgroundColor: "hsl(28 95% 55%)" } as const;

/**
 * Text the search covers, drawn as given, with each match of the words in the field marked in place. `id` names this text
 * on the tab; a match is `<id>#<n>`, which is how the view tells the current one apart (`data-canvas-find`). Given in
 * parts, the text reads as one run but is drawn as those parts while nothing matches, exactly as it was before.
 */
export function Findable({ id, text: given }: { id: string; text: string | string[] }) {
  const { query, current } = useContext(FindContext);
  const text = typeof given === "string" ? given : given.join("");
  const runs = query ? findInText(text, query) : [];
  if (runs.length === 0) return <>{given}</>;
  const out: ReactNode[] = [];
  let at = 0;
  runs.forEach(([start, end], index) => {
    if (start > at) out.push(text.slice(at, start));
    const key = `${id}#${index}`;
    out.push(
      <span
        key={key}
        style={key === current ? CURRENT : MATCH}
        data-canvas-find={key}
        data-canvas-find-current={key === current ? "" : undefined}
        data-canvas-new="search"
      >
        {text.slice(start, end)}
      </span>,
    );
    at = end;
  });
  if (at < text.length) out.push(text.slice(at));
  return <>{out}</>;
}

/**
 * The zoom bar's square button, quiet, and dimmed and inert while it can do nothing. Dimmed is a solid grey, what a 40 percent fade
 * of the quiet icon drew over the chrome, never a fade: an icon at lowered opacity draws lighter where its strokes overlap.
 */
/* A press keeps the focus in the field, so Enter goes on stepping and a touch keyboard stays up. */
const keepFocus = (event: React.MouseEvent) => event.preventDefault();
const FIELD_BUTTON = cn(BAR_ITEM, BAR_SQUARE, BAR_QUIET_ICON, "disabled:pointer-events-none disabled:text-[rgb(80_83_83)]");

export function CanvasSearch({
  query,
  at,
  total,
  onOpen,
  onQuery,
  onStep,
  onClose,
}: {
  /** The words typed, or null while the field is closed. */
  query: string | null;
  /** The current match, 0-based, and how many there are. */
  at: number;
  total: number;
  onOpen: () => void;
  onQuery: (query: string) => void;
  onStep: (by: 1 | -1) => void;
  onClose: () => void;
}) {
  const open = query !== null;
  const [present, shown] = useOpenState(open);
  const inputRef = useRef<HTMLInputElement | null>(null);
  /** Stepping only does something with a second match to go to. */
  const canStep = total > 1;

  /* Synchronous, so the field exists and takes focus inside the press itself: a touch keyboard only opens for a focus that
     happens during the gesture. */
  const show = useCallback(() => {
    flushSync(onOpen);
    inputRef.current?.focus();
  }, [onOpen]);

  /* The shortcut toggles. One listener for the page's life, reading the latest state, so it is never re-added behind others. */
  const toggle = useRef(() => {});
  toggle.current = open ? onClose : show;
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const key = event.key.toLowerCase();
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey || (key !== "k" && key !== "f")) return;
      event.preventDefault();
      toggle.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const count = total > 0 ? `${at + 1} of ${total}` : query?.trim() ? "No matches" : "";

  return (
    <div data-canvas-search="" data-canvas-new="search">
      <button
        type="button"
        aria-label="Find on this tab"
        aria-pressed={open}
        aria-keyshortcuts="Meta+F Control+F Meta+K Control+K"
        title="Find on this tab"
        onClick={() => (open ? onClose() : show())}
        /* One more control of the zoom bar; lifted like a selected tab while the field is open. */
        className={cn(BAR_ITEM, BAR_SQUARE, open ? BAR_TAB_ON : BAR_QUIET_ICON)}
      >
        <IconSearch />
      </button>
      {open || present ? (
        <div
          data-open={open && shown}
          style={MOTION_STYLE}
          /* Under the zoom bar, right-aligned with it; at phone width as wide as the window less the bar's 24px inset each
             side. The buttons sit inside its edge as the bar's own do. */
          className={cn(
            "absolute right-0 top-[calc(100%+12px)] flex h-12 w-[min(400px,calc(100vw-48px))] items-center gap-1 rounded-full bg-[hsl(180_15%_5.5%)] pl-5 pr-2 shadow-[0px_4px_16px_0px_rgba(0,0,0,0.04),0px_10px_32px_0px_rgba(0,0,0,0.04)]",
            PANEL_MOTION,
          )}
          data-canvas-chrome=""
          data-canvas-search-field=""
        >
          <input
            ref={inputRef}
            type="text"
            enterKeyHint="search"
            aria-label="Find on this tab"
            placeholder="Find on this tab"
            autoComplete="off"
            spellCheck={false}
            value={query ?? ""}
            onChange={(event) => onQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                if (canStep) onStep(event.shiftKey ? -1 : 1);
              } else if (event.key === "Escape") onClose();
              else return;
              event.preventDefault();
            }}
            /* 16px on a touch screen, because a smaller field makes a phone zoom the whole page in on focus. */
            className="min-w-0 flex-1 bg-transparent text-[1rem] font-medium text-white outline-none placeholder:text-[rgb(109_112_112)] sm:text-[0.875rem]"
          />
          {count ? (
            <span aria-live="polite" className="mr-2 shrink-0 text-[0.8125rem] tabular-nums text-[rgb(121_124_124)]" data-canvas-search-count="">
              {count}
            </span>
          ) : null}
          <button type="button" aria-label="Previous match" title="Previous match" disabled={!canStep} onClick={() => onStep(-1)} className={FIELD_BUTTON} onMouseDown={keepFocus} data-canvas-search-step="previous">
            <IconChevron className="rotate-180" />
          </button>
          <button type="button" aria-label="Next match" title="Next match" disabled={!canStep} onClick={() => onStep(1)} className={FIELD_BUTTON} onMouseDown={keepFocus} data-canvas-search-step="next">
            <IconChevron />
          </button>
          <button type="button" aria-label="Close" title="Close" onClick={onClose} className={FIELD_BUTTON} onMouseDown={keepFocus} data-canvas-search-close="">
            <IconClose />
          </button>
        </div>
      ) : null}
    </div>
  );
}
