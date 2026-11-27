/** The one row the canvas mod draws above the prompt, or null for none. */
export type CanvasRow =
  | { kind: 'waiting'; slug: string; title: string; comments: number; sent?: number }
  | { kind: 'working'; slug: string; title: string; what: string }
  | { kind: 'run'; slug: string; title: string; label: string; done?: number; total?: number; startedAt: string | null; now?: number }
  | { kind: 'done'; slug: string; title: string; screens: number }

declare module 'claude-code' {
  interface PluginState {
    'design-canvas': { row: Shaped<CanvasRow | null> }
  }
}
