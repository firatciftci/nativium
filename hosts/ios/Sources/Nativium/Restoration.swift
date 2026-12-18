import Foundation

@MainActor final class WindowState {
  let id: String
  var sessions: Dictionary<String, Dictionary<String, String>> = [:]
  var version = 0.0
  var isDiscarded = false
  var launches: Array<PendingLaunch> = []
  var focused: Array<PendingLaunch> = []
  var onFocus: ((PendingLaunch) -> Void)?

  init(id: String) {
    self.id = id
  }
}

@MainActor enum Restoration {
  static let activityType = "dev.nativium.restoration"
  static let main = "main"
  private static var states: Dictionary<String, WindowState> = [:]

  private static func file(_ id: String) -> URL {
    let name = id.unicodeScalars.map { CharacterSet.alphanumerics.contains($0) || $0 == "-" ? String($0) : "_" }
      .joined()
    return FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0]
      .appending(path: "dev.nativium.session.\(name).json")
  }

  static func state(_ id: String) -> WindowState {
    if let found = states[id] { return found }
    let state = WindowState(id: id)
    states[id] = state
    return state
  }

  static func of(_ view: NativiumView?) -> WindowState {
    state(view?.windowId ?? main)
  }

  static func begin(_ id: String, isRestoring: Bool) {
    let file = file(id)
    defer { try? FileManager.default.removeItem(at: file) }
    if let state = states[id] {
      state.isDiscarded = isRestoring
      return
    }
    let state = state(id)
    guard isRestoring, let data = try? Data(contentsOf: file),
      let sessions = try? JSONDecoder().decode([String: [String: String]].self, from: data)
    else { return }
    state.sessions = sessions
    state.version += 1
    state.isDiscarded = true
  }

  static func discard(_ id: String) {
    states[id] = nil
    try? FileManager.default.removeItem(at: file(id))
  }

  static func save() {
    for state in states.values {
      guard let data = try? JSONEncoder().encode(state.sessions) else { continue }
      try? data.write(to: file(state.id), options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
    }
  }
}
