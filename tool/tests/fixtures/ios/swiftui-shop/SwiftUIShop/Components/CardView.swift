import SwiftUI

/// A rounded panel with an optional title over its content.
struct CardView<Content: View>: View {
  var title: String?
  @ViewBuilder let content: Content

  init(title: String? = nil, @ViewBuilder content: () -> Content) {
    self.title = title
    self.content = content()
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 12) {
      if let title {
        Text(title).font(.headline)
      }
      content
    }
    .padding(16)
    .frame(maxWidth: .infinity, alignment: .leading)
    .background(Color(.secondarySystemBackground), in: RoundedRectangle(cornerRadius: 16))
  }
}

#Preview {
  CardView(title: "Summary") {
    Text("2 × Coffee beans")
  }
  .padding()
}
