/**
 * design-canvas adapter: the named states of an app that is not a Next app, and the only file that touches this project's data.
 *
 * Optional. The canvas's own browser (the capture, and Open through the canvas server) bundles this file with the skill's esbuild
 * and runs it before any of the app's own scripts, when a frame names a state (`?canvas=<id>`). Nothing here reaches the app's
 * build: the app never imports it.
 *
 * Prefer data the declaration already says: a screen's `storage` (localStorage and sessionStorage, planted before the app runs),
 * its `clock` (a fixed date), its steps and its network rules. A named state is for what those cannot reach.
 *
 * Each state is a function run before the app's scripts: it may write storage, set a global, or wrap `fetch`; it imports no app
 * code (it runs before the app exists). A state that needs the app's own store (Pinia, a Svelte store, an NgRx store) also gives
 * `ready`, run once the app has loaded, and reaches the store through a dev-only setter the agent adds in app code as one marked
 * line (`window.__canvasStore = store; // design-canvas:local`):
 *
 *   export const STATES = {
 *     empty() {
 *       localStorage.setItem("trips.v1", JSON.stringify([]));
 *     },
 *     overBudget: {
 *       before() { localStorage.setItem("budget.v1", JSON.stringify({ limit: 100 })); },
 *       ready() { window.__canvasStore.spend(140); },
 *     },
 *   };
 *
 * Write down the facts each state relies on, each one verified in the code: which keys the app reads, which stores persist, which
 * data comes from where. An unknown id is reported by the canvas and the frame fails, never silently shows the default.
 *
 * DELETE WITH: the design-canvas/ folder, along with any dev-only setter it calls in app code (each one a marked local line).
 */

/** Every state the declaration may name. */
export const STATES = {
  /**
   * Replace. One entry per named state, each with a comment saying what a person would have had to do to be in it: a state
   * nobody can reach is a state the canvas should not be drawing.
   */
};
