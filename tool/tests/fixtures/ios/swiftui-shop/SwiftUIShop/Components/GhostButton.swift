import SwiftUI

/// A full-width outlined button. It looks much like PrimaryButton's secondary kind.
struct GhostButton: View {
  let title: String
  let action: () -> Void

  init(_ title: String, action: @escaping () -> Void) {
    self.title = title
    self.action = action
  }

  var body: some View {
    Button(action: action) {
      Text(title)
        .font(.body.weight(.semibold))
        .frame(maxWidth: .infinity, minHeight: 50)
        .foregroundStyle(Color.accentColor)
        .overlay(RoundedRectangle(cornerRadius: 12).stroke(Color.accentColor, lineWidth: 1))
    }
    .buttonStyle(.plain)
  }
}

#Preview {
  GhostButton("Sign out") {}
    .padding()
}
