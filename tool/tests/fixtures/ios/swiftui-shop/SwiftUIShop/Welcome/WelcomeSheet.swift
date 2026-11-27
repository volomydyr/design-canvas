import SwiftUI

/// Shown once, on the first launch.
struct WelcomeSheet: View {
  let done: () -> Void

  var body: some View {
    VStack(spacing: 20) {
      Spacer()
      Image(systemName: "bag.fill")
        .font(.system(size: 64))
        .foregroundStyle(Color.accentColor)
      Text("Welcome to Shop").font(.largeTitle.bold())
      Text("Track your orders and reorder what you like in one tap")
        .multilineTextAlignment(.center)
        .foregroundStyle(.secondary)
      Spacer()
      PrimaryButton("Get started", action: done)
    }
    .padding(24)
  }
}

#Preview {
  WelcomeSheet {}
}
