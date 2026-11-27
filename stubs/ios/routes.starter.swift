// design-canvas: screens shown by their address alone, for a screen no press and no link reaches.
//
// When a frame's address names a path listed here, the screen is shown over the app as the whole app, in place of what the app
// opens on. Return nil for every other address; the app then opens as it always does and the frame's link and steps reach the
// screen. The view is built outside the app's own scene, so hand it whatever environment and data it needs.
//
// Runs only when the canvas launched the app (DesignCanvas.swift), never for a real user.
//
// DELETE WITH: the design-canvas/ folder.

import SwiftUI

@objc(DesignCanvasRoutes) final class CanvasRoutes: NSObject, DesignCanvasRouteSource {
  static func view(for address: DesignCanvasAddress) -> AnyView? {
    switch address.path {
    // case "/orders/1":
    //   return AnyView(NavigationStack { OrderDetail(order: .sample) })
    default:
      return nil
    }
  }
}
