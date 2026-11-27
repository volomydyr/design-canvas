// design-canvas: the states a frame can pin, the iPhone form of project/states.ts.
//
// A frame whose address carries `?canvas=<state>` launches the app with that state applied before its first view: set the
// store, a UserDefaults key or the session the screen reads, then return true. A name this file does not know returns false,
// and the frame is marked `canvas-pinned:unknown` so the capture says so instead of photographing the wrong screen.
//
// Runs only when the canvas launched the app (DesignCanvas.swift), never for a real user.
//
// DELETE WITH: the design-canvas/ folder.

import Foundation

@objc(DesignCanvasStates) final class CanvasStates: NSObject, DesignCanvasStateSource {
  static func apply(_ state: String) -> Bool {
    switch state {
    // case "signed-out":
    //   UserDefaults.standard.removeObject(forKey: "session")
    //   return true
    default:
      return false
    }
  }
}
