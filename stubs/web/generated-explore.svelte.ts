/**
 * Every exploration option the app renders, keyed `<slug>/<question>/<option>`. Written by `snap.mjs --explore` from the files
 * under design-canvas/project/explore/; this empty list is what the canvas's slot compiles against before the first round.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
import type { Component } from "svelte";

/* An option is a component that takes the frame's `state` and the real screen's `props` (an object); its module says which states it
   draws (`export const states = [...]`) and, for a whole page, which (`export const page`). */
export type CanvasOption = { component: Component<any>; states: readonly string[]; page?: boolean | string };
export const entry = (component: Component<any>, module: Record<string, unknown>): CanvasOption => ({
  component,
  states: Array.isArray(module.states) ? module.states : [],
  page: typeof module.page === "string" || module.page === true ? module.page : undefined,
});

export const OPTIONS: Record<string, CanvasOption> = {};
