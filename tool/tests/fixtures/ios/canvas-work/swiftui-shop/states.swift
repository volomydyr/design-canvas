// design-canvas: the states a frame can pin, for the shop fixture (what an agent writes into design-canvas/project/states.swift).

#if DEBUG
import Foundation

@objc(DesignCanvasStates) final class CanvasStates: NSObject, DesignCanvasStateSource {
  static func apply(_ state: String) -> Bool {
    switch state {
    case "signed-out":
      UserDefaults.standard.set(false, forKey: "signedIn")
      return true
    case "returning":
      UserDefaults.standard.set(true, forKey: "welcomeSeen")
      return true
    default:
      return false
    }
  }
}
#endif
