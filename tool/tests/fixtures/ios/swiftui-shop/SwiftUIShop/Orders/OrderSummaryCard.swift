import SwiftUI

/// What was ordered and the total, on the order's page.
struct OrderSummaryCard: View {
  let order: Order

  var body: some View {
    CardView(title: "Summary") {
      VStack(spacing: 8) {
        ForEach(order.items) { item in
          HStack {
            Text("\(item.quantity) × \(item.name)")
            Spacer()
            Text(item.price * Decimal(item.quantity), format: .currency(code: "USD"))
          }
        }
        Divider()
        HStack {
          Text("Total").bold()
          Spacer()
          Text(order.total, format: .currency(code: "USD")).bold()
        }
      }
    }
  }
}

#Preview {
  OrderSummaryCard(order: .sample)
    .padding()
}
