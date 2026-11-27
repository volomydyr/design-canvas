import SwiftUI

struct OrderDetailView: View {
  let orderID: Int
  @Environment(OrderStore.self) private var store
  @State private var reordering = false
  @State private var result: ReorderResult?
  @State private var confirmingCancel = false
  @State private var cancelled = false

  var body: some View {
    Group {
      if let order = store.order(orderID) {
        details(order)
      } else if store.phase == .loading {
        ProgressView("Loading order")
      } else {
        ContentUnavailableView("Order not found", systemImage: "questionmark.folder", description: Text("This order is no longer in your list"))
      }
    }
    .navigationTitle("Order details")
    .navigationBarTitleDisplayMode(.inline)
  }

  private func details(_ order: Order) -> some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 16) {
        HStack {
          Text("Order \(order.number)").font(.title2.bold())
          Spacer()
          BadgeView(cancelled ? "Cancelled" : order.status, tone: cancelled ? .neutral : BadgeView.Tone(status: order.status))
        }
        Text("Placed on \(order.placedOn)").foregroundStyle(.secondary)
        OrderSummaryCard(order: order)
        PrimaryButton("Reorder", isLoading: reordering) {
          Task {
            reordering = true
            result = await store.reorder(order) ? .added : .failed
            reordering = false
          }
        }
        .disabled(cancelled)
        PrimaryButton("Cancel order", kind: .destructive) { confirmingCancel = true }
          .disabled(cancelled)
      }
      .padding(20)
    }
    .confirmationDialog("Cancel this order?", isPresented: $confirmingCancel, titleVisibility: .visible) {
      Button("Cancel order", role: .destructive) { cancelled = true }
      Button("Keep order", role: .cancel) {}
    } message: {
      Text("You can't undo this")
    }
    .alert(item: $result) { result in
      Alert(title: Text(result.title), message: Text(result.message), dismissButton: .default(Text("OK")))
    }
  }
}

enum ReorderResult: String, Identifiable {
  case added, failed

  var id: String { rawValue }
  var title: String { self == .added ? "Added to your cart" : "Could not reorder" }
  var message: String { self == .added ? "The items are in your cart again" : "Check your connection and try again" }
}
