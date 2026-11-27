/**
 * The pinned states the sample's screens name. The sample has no app of its own, so nothing here runs in a page: the screen
 * list and the checks read the names.
 */
export const CANVAS_STATES = ["error", "empty", "cards", "compact"] as const;

export function applyCanvasState(state: string | null) {
  return { state, known: state === null || (CANVAS_STATES as readonly string[]).includes(state) };
}
