import SwiftUI

struct Option_orders_summary_1_compact: View {
  static let label = "Compact summary"
  static let note = "The item count and the total on one line"
  static let states = ["default"]
  let state: String
  let props: [String: Any]

  var body: some View {
    let order = props["order"] as? Order ?? .sample
    CardView {
      HStack {
        Text("\(order.itemCount) items")
        Spacer()
        Text(order.total, format: .currency(code: "USD")).bold()
      }
    }
  }
}
