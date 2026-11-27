import SwiftUI

struct OrdersView: View {
  @Environment(OrderStore.self) private var store
  @Environment(AppRouter.self) private var router

  var body: some View {
    @Bindable var router = router
    @Bindable var store = store
    NavigationStack(path: $router.ordersPath) {
      content
        .navigationTitle("Orders")
        .navigationDestination(for: Int.self) { id in OrderDetailView(orderID: id) }
        .toolbar {
          ToolbarItem(placement: .topBarTrailing) {
            Menu {
              Picker("Sort", selection: $store.sortNewestFirst) {
                Text("Newest first").tag(true)
                Text("Oldest first").tag(false)
              }
            } label: {
              Label("Sort", systemImage: "arrow.up.arrow.down")
            }
          }
        }
    }
  }

  @ViewBuilder private var content: some View {
    switch store.phase {
    case .loading:
      ProgressView("Loading orders")
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    case .empty:
      ContentUnavailableView("No orders yet", systemImage: "bag", description: Text("Orders you place show up here"))
    case .failed(let message):
      VStack(spacing: 16) {
        ContentUnavailableView("Could not load orders", systemImage: "wifi.exclamationmark", description: Text(message))
        PrimaryButton("Try again", kind: .secondary) {
          Task { await store.load() }
        }
        .padding(.horizontal, 24)
      }
    case .loaded:
      List(store.sorted) { order in
        NavigationLink(value: order.id) {
          OrderRow(order: order)
        }
      }
    }
  }
}

private struct OrderRow: View {
  let order: Order

  var body: some View {
    HStack {
      VStack(alignment: .leading, spacing: 4) {
        Text("Order \(order.number)").font(.headline)
        Text("Placed on \(order.placedOn)").font(.subheadline).foregroundStyle(.secondary)
      }
      Spacer()
      BadgeView(order.status, tone: BadgeView.Tone(status: order.status))
    }
    .padding(.vertical, 4)
  }
}
