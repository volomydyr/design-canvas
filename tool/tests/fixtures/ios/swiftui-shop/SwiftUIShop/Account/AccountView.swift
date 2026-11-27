import SwiftData
import SwiftUI

struct AccountView: View {
  @AppStorage("signedIn") private var signedIn = true
  @Query private var profiles: [Profile]
  @State private var editing = false

  var body: some View {
    NavigationStack {
      Group {
        if signedIn {
          signedInView
        } else {
          SignedOutView { signedIn = true }
        }
      }
      .navigationTitle("Account")
    }
  }

  private var signedInView: some View {
    ScrollView {
      VStack(spacing: 16) {
        CardView(title: "Profile") {
          VStack(alignment: .leading, spacing: 6) {
            Text(profiles.first?.name ?? "No name yet").font(.title3)
            Text(profiles.first?.email ?? "No email yet").foregroundStyle(.secondary)
          }
        }
        PrimaryButton("Edit profile", kind: .secondary) { editing = true }
        GhostButton("Sign out") { signedIn = false }
      }
      .padding(20)
    }
    .sheet(isPresented: $editing) {
      if let profile = profiles.first {
        EditProfileSheet(profile: profile)
      }
    }
  }
}

/// What the Account tab shows when nobody is signed in.
private struct SignedOutView: View {
  let signIn: () -> Void

  var body: some View {
    VStack(spacing: 16) {
      Image(systemName: "person.crop.circle.badge.questionmark")
        .font(.system(size: 56))
        .foregroundStyle(.secondary)
      Text("You are signed out").font(.title3.bold())
      Text("Sign in to see your profile").foregroundStyle(.secondary)
      Button(action: signIn) {
        Text("Sign in")
          .font(.body.weight(.semibold))
          .frame(maxWidth: .infinity, minHeight: 50)
          .foregroundStyle(.white)
          .background(Color.accentColor, in: RoundedRectangle(cornerRadius: 12))
      }
      .buttonStyle(.plain)
    }
    .padding(24)
  }
}
