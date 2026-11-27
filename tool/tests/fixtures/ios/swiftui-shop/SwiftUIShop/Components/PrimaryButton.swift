import SwiftUI

/// The app's button: a full-width filled button in one of three kinds, with a busy state.
struct PrimaryButton: View {
  enum Kind {
    case primary, secondary, destructive
  }

  let title: String
  var kind: Kind = .primary
  var isLoading = false
  let action: () -> Void

  @Environment(\.isEnabled) private var isEnabled

  init(_ title: String, kind: Kind = .primary, isLoading: Bool = false, action: @escaping () -> Void) {
    self.title = title
    self.kind = kind
    self.isLoading = isLoading
    self.action = action
  }

  var body: some View {
    Button(action: action) {
      ZStack {
        Text(title).opacity(isLoading ? 0 : 1)
        if isLoading { ProgressView().tint(foreground) }
      }
      .font(.body.weight(.semibold))
      .frame(maxWidth: .infinity, minHeight: 50)
      .foregroundStyle(foreground)
      .background(background, in: RoundedRectangle(cornerRadius: 12))
      .opacity(isEnabled ? 1 : 0.45)
    }
    .buttonStyle(.plain)
    .disabled(isLoading)
  }

  private var background: Color {
    switch kind {
    case .primary: Color.accentColor
    case .secondary: Color(.secondarySystemFill)
    case .destructive: Color.red.opacity(0.12)
    }
  }

  private var foreground: Color {
    switch kind {
    case .primary: .white
    case .secondary: .primary
    case .destructive: .red
    }
  }
}

#Preview {
  VStack(spacing: 12) {
    PrimaryButton("Reorder") {}
    PrimaryButton("Try again", kind: .secondary) {}
    PrimaryButton("Cancel order", kind: .destructive) {}
    PrimaryButton("Reorder", isLoading: true) {}
  }
  .padding()
}
