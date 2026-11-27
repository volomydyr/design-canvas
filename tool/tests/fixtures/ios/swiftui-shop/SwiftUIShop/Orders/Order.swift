import Foundation

struct Order: Codable, Identifiable, Hashable {
  struct Item: Codable, Identifiable, Hashable {
    var id: Int
    var name: String
    var quantity: Int
    var price: Decimal
  }

  var id: Int
  var number: String
  var placedOn: String
  var status: String
  var items: [Item]

  var total: Decimal { items.reduce(0) { $0 + $1.price * Decimal($1.quantity) } }
  var itemCount: Int { items.reduce(0) { $0 + $1.quantity } }

  static let sample = Order(
    id: 1,
    number: "1001",
    placedOn: "March 3",
    status: "Delivered",
    items: [
      Item(id: 1, name: "Coffee beans", quantity: 2, price: 14),
      Item(id: 2, name: "Paper filters", quantity: 1, price: 4.5),
    ]
  )
}
