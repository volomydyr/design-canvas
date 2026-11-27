import SwiftUI

struct Option_orders_summary_2_itemized: View {
  static let label = "Itemized summary"
  static let note = "Every item on its own row with its price, the total under them"
  static let states = ["default"]
  let state: String
  let props: [String: Any]

  var body: some View {
    let order = props["order"] as? Order ?? .sample
    CardView(title: "Items") {
      VStack(spacing: 10) {
        ForEach(order.items) { item in
          HStack {
            VStack(alignment: .leading) {
              Text(item.name)
              Text("Quantity \(item.quantity)").font(.caption).foregroundStyle(.secondary)
            }
            Spacer()
            Text(item.price * Decimal(item.quantity), format: .currency(code: "USD"))
          }
        }
        Divider()
        HStack {
          BadgeView(order.status, tone: BadgeView.Tone(status: order.status))
          Spacer()
          Text(order.total, format: .currency(code: "USD")).bold()
        }
      }
    }
  }
}
