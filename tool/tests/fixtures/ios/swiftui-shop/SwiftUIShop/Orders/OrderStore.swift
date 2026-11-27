import Foundation

/// The orders, loaded once from the shop's server, and the one request that changes anything there (a reorder).
@Observable
final class OrderStore {
  enum Phase: Equatable {
    case loading
    case loaded
    case empty
    case failed(String)
  }

  private(set) var phase: Phase = .loading
  private(set) var orders: [Order] = []
  var sortNewestFirst = true

  /// The shop's server: the small local one the tests serve from server/ (orders.json), or the one a launch argument
  /// `-apiBase <address>` names. With neither running, the list shows its failed state.
  private var base: String { UserDefaults.standard.string(forKey: "apiBase") ?? "http://127.0.0.1:4791" }

  var sorted: [Order] { sortNewestFirst ? orders.sorted { $0.id > $1.id } : orders.sorted { $0.id < $1.id } }

  func order(_ id: Int) -> Order? { orders.first { $0.id == id } }

  func load() async {
    phase = .loading
    do {
      let (data, response) = try await URLSession.shared.data(from: URL(string: "\(base)/api/orders")!)
      guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw URLError(.badServerResponse) }
      orders = try JSONDecoder().decode([Order].self, from: data)
      phase = orders.isEmpty ? .empty : .loaded
    } catch {
      orders = []
      phase = .failed("Check your connection and try again")
    }
  }

  /// Puts an order's items in the cart again (a POST to /api/cart, an address no read shares). True when the server took it.
  func reorder(_ order: Order) async -> Bool {
    var request = URLRequest(url: URL(string: "\(base)/api/cart")!)
    request.httpMethod = "POST"
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    request.httpBody = try? JSONEncoder().encode(["order": order.id])
    do {
      let (_, response) = try await URLSession.shared.data(for: request)
      return (response as? HTTPURLResponse)?.statusCode == 200
    } catch {
      return false
    }
  }
}
