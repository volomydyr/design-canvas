import SwiftData
import SwiftUI

@main
struct ShopApp: App {
  @State private var store = OrderStore()
  @State private var router = AppRouter()

  var body: some Scene {
    WindowGroup {
      RootView()
        .environment(store)
        .environment(router)
        .onOpenURL { url in router.open(url) }
    }
    .modelContainer(for: Profile.self)
  }
}

/// Which tab is showing and what is pushed on the Orders tab, so a link can open a screen.
@Observable
final class AppRouter {
  enum Tab: Hashable {
    case orders, account
  }

  var tab: Tab = .orders
  var ordersPath: [Int] = []

  /// `shopfixture://orders` opens the Orders tab; `shopfixture://orders/1` opens order 1 on it.
  func open(_ url: URL) {
    guard url.scheme == "shopfixture" else { return }
    switch url.host {
    case "orders":
      tab = .orders
      if let id = Int(url.lastPathComponent) {
        ordersPath = [id]
      } else {
        ordersPath = []
      }
    case "account":
      tab = .account
    default:
      break
    }
  }
}
