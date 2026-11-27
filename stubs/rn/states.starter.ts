/**
 * design-canvas adapter: the named states of this React Native app, and the only file that touches its stores or data.
 *
 * Optional. A screen with no state opens its route untouched; a frame that names one (`route?canvas=<id>`) reaches the app
 * through the canvas's part in it (`CanvasNative`, mounted in the root layout as `<CanvasNative pin={pinCanvasState} />`), which
 * calls `pinCanvasState(id)` before it navigates to the route, so the state is in place before the screen mounts. Delete this
 * file and the pin on that line and the canvas still works, without states.
 *
 * Write down the facts this relies on, each one verified in the code: which stores persist (AsyncStorage, MMKV, SecureStore)
 * and so have to be overridden, which are plain in-memory stores, and which data comes from a module-level array that needs a
 * development-only setter. Without those facts a state can silently fail to pin.
 *
 * The canvas's part runs only in a development bundle (`__DEV__`), never in a production build or a test run, so nothing here is
 * reached outside the canvas.
 *
 * DELETE WITH: the design-canvas/ folder, along with any development-only setter it calls in app code (each one a marked local
 * line).
 */

/** Every state the declaration may name. An unknown id is reported, never silently ignored. */
const STATES: Record<string, () => void> = {
  /**
   * Replace. One entry per named state, each with a comment saying what a person would have had to do to be in it: a state
   * nobody can reach is a state the canvas should not be drawing.
   */
};

/**
 * Apply a named state: what the canvas's part calls before it opens the frame's route. Returns whether the state is known; an
 * unknown one marks the screen `canvas-pinned:unknown` and its open is refused, so the capture keeps that frame's previous picture.
 */
export function pinCanvasState(id: string): { known: boolean } {
  const apply = STATES[id];
  if (!apply) {
    console.error(`[design-canvas] Unknown pinned state "${id}". The frame is showing the default.`);
    return { known: false };
  }
  apply();
  return { known: true };
}
