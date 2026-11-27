import SwiftUI

/// A labeled text field on one row.
struct FieldRow: View {
  let label: String
  @Binding var text: String
  var prompt = ""

  var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      Text(label).font(.subheadline).foregroundStyle(.secondary)
      TextField(label, text: $text, prompt: Text(prompt))
        .textFieldStyle(.roundedBorder)
    }
  }
}

#Preview {
  VStack(spacing: 16) {
    FieldRow(label: "Name", text: .constant("Sam Lee"))
    FieldRow(label: "Email", text: .constant(""), prompt: "name@example.com")
  }
  .padding()
}
