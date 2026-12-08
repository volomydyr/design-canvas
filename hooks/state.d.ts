/**
 * The Design Canvas mod's state contract: the mod keeps no values in `$.state`. It draws nothing of its own; it listens on the
 * project's canvases, takes their presses and tells of a finished round.
 */
export type CanvasModState = Record<string, never>

declare module 'claude-code' {
  interface PluginState {
    'design-canvas': CanvasModState
  }
}
