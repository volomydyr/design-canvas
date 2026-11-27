import SwiftData
import SwiftUI

/// Changes the profile on the phone (the app's local store, no request).
struct EditProfileSheet: View {
  let profile: Profile
  @Environment(\.dismiss) private var dismiss
  @Environment(\.modelContext) private var context
  @State private var name = ""
  @State private var email = ""

  var body: some View {
    NavigationStack {
      VStack(spacing: 16) {
        FieldRow(label: "Name", text: $name, prompt: "Your name")
        FieldRow(label: "Email", text: $email, prompt: "name@example.com")
        Spacer()
        PrimaryButton("Save") {
          profile.name = name
          profile.email = email
          try? context.save()
          dismiss()
        }
        .disabled(name.isEmpty || email.isEmpty)
      }
      .padding(20)
      .navigationTitle("Edit profile")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button("Cancel") { dismiss() }
        }
      }
    }
    .onAppear {
      name = profile.name
      email = profile.email
    }
    .presentationDetents([.medium, .large])
  }
}
