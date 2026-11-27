import SwiftUI

/// A short status word in a tinted capsule.
struct BadgeView: View {
  enum Tone {
    case neutral, success, warning

    /// The tone an order's status is shown in.
    init(status: String) {
      switch status {
      case "Delivered": self = .success
      case "Processing": self = .warning
      default: self = .neutral
      }
    }
  }

  let text: String
  var tone: Tone = .neutral

  init(_ text: String, tone: Tone = .neutral) {
    self.text = text
    self.tone = tone
  }

  var body: some View {
    Text(text)
      .font(.caption.weight(.semibold))
      .padding(.horizontal, 10)
      .padding(.vertical, 4)
      .foregroundStyle(color)
      .background(color.opacity(0.14), in: Capsule())
  }

  private var color: Color {
    switch tone {
    case .neutral: .secondary
    case .success: .green
    case .warning: .orange
    }
  }
}

#Preview {
  HStack {
    BadgeView("Shipped")
    BadgeView("Delivered", tone: .success)
    BadgeView("Processing", tone: .warning)
  }
  .padding()
}
