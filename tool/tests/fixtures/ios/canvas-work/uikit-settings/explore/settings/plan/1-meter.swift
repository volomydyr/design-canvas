import SwiftUI

struct Option_settings_plan_1_meter: View {
  static let label = "Storage meter"
  static let note = "The plan with a bar of the storage used"
  static let states = ["default"]
  let state: String
  let props: [String: Any]

  var body: some View {
    let used = props["used"] as? Int ?? 2
    let limit = props["limit"] as? Int ?? 5
    VStack(alignment: .leading, spacing: 8) {
      Text("Free plan").font(.title3)
      ProgressView(value: Double(used), total: Double(limit))
      Text("\(used) GB of \(limit) GB used").font(.subheadline).foregroundStyle(.secondary)
    }
    .padding(.horizontal, 20)
    .padding(.vertical, 16)
  }
}
