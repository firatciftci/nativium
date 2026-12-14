import Foundation

@MainActor enum Restoration {
  static let activityType = "dev.nativium.restoration"
  private static var isDiscarded = false

  private static var file: URL {
    FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0]
      .appending(path: "dev.nativium.session.json")
  }

  static func begin(isRestoring: Bool) {
    defer { try? FileManager.default.removeItem(at: file) }
    guard isRestoring, let data = try? Data(contentsOf: file),
      let sessions = try? JSONDecoder().decode([String: [String: String]].self, from: data)
    else { return }
    StorageHost.sessions = sessions
    isDiscarded = true
  }

  static func takeDiscarded() -> Bool {
    defer { isDiscarded = false }
    return isDiscarded
  }

  static func save() {
    guard let data = try? JSONEncoder().encode(StorageHost.sessions) else { return }
    try? data.write(to: file, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
  }
}
