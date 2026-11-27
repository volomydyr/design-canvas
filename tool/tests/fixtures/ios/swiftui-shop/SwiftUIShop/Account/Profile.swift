import Foundation
import SwiftData

/// The signed-in person's details, kept on the phone.
@Model
final class Profile {
  var name: String
  var email: String

  init(name: String, email: String) {
    self.name = name
    self.email = email
  }

  /// The first launch starts with one profile.
  static func seedIfEmpty(_ context: ModelContext) {
    let count = (try? context.fetchCount(FetchDescriptor<Profile>())) ?? 0
    guard count == 0 else { return }
    context.insert(Profile(name: "Sam Lee", email: "sam@example.com"))
    try? context.save()
  }
}
