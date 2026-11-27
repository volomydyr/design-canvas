/**
 * Tells the canvas mod whether the window has the focus, so a finished round raises a notification only for someone away from
 * the terminal. Draws nothing. Where the surface does not report focus, it reads as focused.
 */
import type { ClientModule } from 'claude-code'

const Focus: ClientModule<null, boolean> = (_props, surface) => {
  if (surface.state !== surface.isWindowFocused) {
    surface.setState(surface.isWindowFocused)
    surface.post({ focused: surface.isWindowFocused })
  }
  return surface.elements.Box({})
}

export default Focus
