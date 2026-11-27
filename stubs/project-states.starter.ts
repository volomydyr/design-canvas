"use client";

/**
 * design-canvas adapter: the named states, and the only file that touches this project's stores or data.
 *
 * Optional. State pinning is per project: another repo keeps its state elsewhere, or has none worth pinning.
 * The core never asks whether this file exists; it only appends `?canvas=<id>` when a screen declares a
 * state, and a screen with no state renders its route untouched. Delete this file and `canvas-state-pin.tsx`
 * and the canvas still works.
 *
 * It runs at module scope rather than in an effect because the states have to be in place before the app's
 * own components mount. A page that reads a store once into `useState` on mount, or memoizes a selector
 * with an empty dependency list, would otherwise render the default while the declaration claims a special
 * case. This applies as the module is evaluated in the frame, which is before React renders.
 *
 * Write down the facts this relies on, each one verified in the code: which stores persist and so have to
 * be skipped or overridden, which are plain in-memory stores, and which data comes from a module-level array
 * that needs a dev-only setter. Without those facts a state can silently fail to pin.
 *
 * DELETE WITH: the design-canvas/ folder, along with any dev-only setter it calls in app code (each one a marked local line).
 */

/* The query parameter a canvas frame names its state with, the same word the canvas writes into every frame's address. */
const CANVAS_STATE_PARAM = "canvas";

/** Every state the declaration may name. An unknown id is reported, never silently ignored. */
const STATES: Record<string, () => void> = {
  /**
   * Replace. One entry per named state, each with a comment saying what a person would have had to do
   * to be in it: a state nobody can reach is a state the canvas should not be drawing.
   */
};

/**
 * May a state be pinned in this build? Development always; a production build only when it opted in; a test run never.
 *
 *   return process.env.NODE_ENV !== "production" || process.env.NEXT_PUBLIC_CANVAS_PINS === "1";
 *
 * A test runner (Vitest, Jest, or anything that sets NODE_ENV to "test") gets no pin whatever the URL says: a pin is a shortcut into
 * the real code path for a picture, never a second path a test could exercise instead of the real one.
 *
 * Both halves are needed:
 *   - `NODE_ENV !== "production"` alone: captures run against a production build (dev compiles routes
 *     inside the capture's load budget), and that build would pin nothing while every frame claims its state.
 *   - `NEXT_PUBLIC_CANVAS_PINS === "1"` alone: a plain `npm run dev` would pin nothing, so Open would land
 *     on the default page under every frame. Open has to open the right state with no setup.
 *
 * `NEXT_PUBLIC_*` is inlined at build time, so an ordinary production build compiles the second half to
 * `false` and the pins cannot be reached however the URL is crafted. Turning them on in production is a
 * deliberate act by somebody capturing or deploying a canvas, greppable in one place.
 *
 * Every reader of a canvas URL param in app code goes through this function. Never test the env variable
 * directly at a call site: hand-written `=== "1"` checks drift apart.
 *
 * A bundle with no `process` at all (Vite replaces `process.env.NODE_ENV` and nothing else, so its production build has none) pins
 * nothing rather than throwing. A React app on Vite gets this file with Vite's guard in place of the line that reads
 * `NEXT_PUBLIC_CANVAS_PINS`: `import.meta.env.DEV`, the canvas's own development-mode build (`MODE === "development"`), or
 * `VITE_CANVAS_PINS === "1"`.
 */
export function canvasPinsAllowed(): boolean {
  if (typeof process !== "undefined" && (process.env.NODE_ENV === "test" || process.env.VITEST || process.env.JEST_WORKER_ID)) return false;
  try {
    return process.env.NODE_ENV !== "production" || process.env.NEXT_PUBLIC_CANVAS_PINS === "1";
  } catch {
    return false;
  }
}

/**
 * Is this page being photographed? True only inside `capture.mjs`'s browser, which sets
 * `window.__designCanvasCapture` before any app code runs.
 *
 * A pin means "open this state"; this means "a frame is being taken of it". Keep them apart. A shortcut that
 * exists only to make a picture sensible (a list painted with eight rows so a dialog frame is not captured down to
 * row fifty) goes behind both, never behind the pin alone: the Open button carries the very same URL, and a list
 * that stops at eight for the person who pressed it reads as a broken product. A capture-only shortcut is fine for
 * the picture and never reaches what Open shows. Prefer the declaration's `oneViewport` over any shortcut at all:
 * frame height belongs to the capture.
 */
export function canvasCapturing(): boolean {
  if (!canvasPinsAllowed() || typeof window === "undefined") return false;
  return (window as Window & { __designCanvasCapture?: boolean }).__designCanvasCapture === true;
}

/** The state this document was asked to show, or null when it is not a canvas frame. */
export function canvasStateId(): string | null {
  if (!canvasPinsAllowed()) return null;
  if (typeof window === "undefined") return null;
  return new URLSearchParams(window.location.search).get(CANVAS_STATE_PARAM);
}

let applied: string | null = null;

/**
 * Apply the pinned state. Idempotent, and silent on a page that is not in the canvas. Returns what it
 * did, for the caller to report.
 */
export function applyCanvasState(): { state: string | null; known: boolean } {
  const id = canvasStateId();
  if (!id) return { state: null, known: true };
  if (applied === id) return { state: id, known: true };
  const apply = STATES[id];
  if (!apply) {
    /* A declared state with no implementation would otherwise render the default under the state's name. The pin component marks
       the page unknown, and the capture fails the frame on it (or on this line) and keeps the previous picture. */
    console.error(
      `[design-canvas] Unknown pinned state "${id}". The frame is showing the default.`,
    );
    return { state: id, known: false };
  }
  apply();
  applied = id;
  return { state: id, known: true };
}

/* Applied on import, which is the earliest moment available inside the frame. The component in
   `./canvas-state-pin.tsx` calls it again on its first render, because a client-side navigation changes
   the query without re-evaluating this module. */
applyCanvasState();
