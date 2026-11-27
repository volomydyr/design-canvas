import SwiftUI

struct Option_settings_plan_2_quiet: View {
  static let label = "Quiet line"
  static let note = "One line under the title, no banner"
  static let states = ["default"]
  let state: String
  let props: [String: Any]

  var body: some View {
    let used = props["used"] as? Int ?? 2
    let limit = props["limit"] as? Int ?? 5
    Text("Free plan, \(used) GB of \(limit) GB used")
      .font(.footnote)
      .foregroundStyle(.secondary)
      .frame(maxWidth: .infinity, alignment: .leading)
      .padding(.horizontal, 20)
      .padding(.vertical, 12)
  }
}
