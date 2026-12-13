import CryptoKit
import Foundation

struct BundleManifest: Codable, Sendable {
  let id: String
  let runtime: String
  let created: String
  let files: [String: String]
}

@MainActor enum BundleUpdates {
  private struct State: Codable {
    var active: String?
    var previous: String?
    var waiting: String?
    var launching: String?
    var failed: [String] = []
  }

  private static let root = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
    .appending(path: "dev.nativium.updates")
  private static var embedded: URL?
  private(set) static var files: URL?

  private static var config: (url: URL, publicKey: String)? {
    guard let entry = Bundle.main.object(forInfoDictionaryKey: "nativiumUpdates") as? [String: String],
      let url = entry["url"].flatMap(URL.init(string:)), let publicKey = entry["publicKey"]
    else { return nil }
    return (url.hasDirectoryPath ? url : url.appending(path: ""), publicKey)
  }

  static func manifest(in directory: URL) -> BundleManifest? {
    (try? Data(contentsOf: directory.appending(path: "update.json")))
      .flatMap { try? JSONDecoder().decode(BundleManifest.self, from: $0) }
  }

  private static func load() -> State {
    (try? Data(contentsOf: root.appending(path: "state.json")))
      .flatMap { try? JSONDecoder().decode(State.self, from: $0) } ?? State()
  }

  private static func save(_ state: State) {
    try? FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
    try? JSONEncoder().encode(state).write(to: root.appending(path: "state.json"), options: .atomic)
  }

  static func launch(embedded: URL) -> URL {
    if let files { return files }
    self.embedded = embedded
    var state = load()
    if let launching = state.launching {
      state.failed.append(launching)
      if state.active == launching { state.active = state.previous }
      state.launching = nil
    }
    if let waiting = state.waiting {
      state.previous = state.active
      state.active = waiting
      state.waiting = nil
      state.launching = waiting
    }
    let base = manifest(in: embedded)
    let chosen = state.active.map { root.appending(path: $0) }.flatMap { directory -> URL? in
      guard let next = manifest(in: directory), let base, next.runtime == base.runtime, next.created > base.created
      else { return nil }
      return directory
    }
    if chosen == nil {
      state.active = nil
      state.launching = nil
    }
    save(state)
    let files = chosen ?? embedded
    self.files = files
    return files
  }

  static func ready() {
    var state = load()
    guard state.launching != nil else { return }
    state.launching = nil
    save(state)
  }

  static var active: BundleManifest? { files.flatMap(manifest(in:)) }

  static var waiting: BundleManifest? { load().waiting.flatMap { manifest(in: root.appending(path: $0)) } }

  private static func hex(_ data: Data) -> String {
    SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
  }

  private static func fetch(_ url: URL) async throws -> Data {
    let (data, response) = try await URLSession.shared.data(from: url)
    if let status = (response as? HTTPURLResponse)?.statusCode, !(200..<300).contains(status) {
      throw DOMError.network("\(url) answered \(status)")
    }
    return data
  }

  static func check() async throws -> BundleManifest? {
    guard let config, let current = active else { return nil }
    let text = try await fetch(config.url.appending(path: "manifest.json"))
    let signed = try await fetch(config.url.appending(path: "manifest.sig"))
    let signature = Data(base64Encoded: String(decoding: signed, as: UTF8.self).trimmingCharacters(in: .whitespacesAndNewlines))
    guard let signature, let keyData = Data(base64Encoded: config.publicKey),
      let key = try? P256.Signing.PublicKey(derRepresentation: keyData),
      let ecdsa = try? P256.Signing.ECDSASignature(derRepresentation: signature),
      key.isValidSignature(ecdsa, for: text)
    else { throw DOMError.security("the update's signature doesn't match updates.publicKey") }
    let next = try JSONDecoder().decode(BundleManifest.self, from: text)
    guard next.id.wholeMatch(of: /[0-9a-f]{64}/) != nil else { throw DOMError.data("the update's id isn't a SHA-256 hash") }
    guard next.runtime == current.runtime else {
      throw DOMError.notSupported("the update needs native code that this build of the app doesn't have")
    }
    var state = load()
    guard next.id != current.id, next.id != state.waiting, !state.failed.contains(next.id) else { return nil }
    let partial = root.appending(path: "\(next.id).partial")
    try? FileManager.default.removeItem(at: partial)
    let sources = [files, embedded].compactMap { $0 }.compactMap { directory in
      manifest(in: directory).map { (directory, $0) }
    }
    for (file, hash) in next.files {
      let target = partial.appending(path: file)
      guard target.standardized.path.hasPrefix(partial.standardized.path + "/") else {
        throw DOMError.security("the update names a file outside its folder")
      }
      try FileManager.default.createDirectory(at: target.deletingLastPathComponent(), withIntermediateDirectories: true)
      if let (directory, _) = sources.first(where: { $0.1.files[file] == hash }),
        (try? FileManager.default.copyItem(at: directory.appending(path: file), to: target)) != nil
      {
        continue
      }
      let data = try await fetch(config.url.appending(path: "files/\(hash)"))
      guard hex(data) == hash else { throw DOMError.security("the update's \(file) doesn't match its hash") }
      try data.write(to: target)
    }
    try text.write(to: partial.appending(path: "update.json"))
    let directory = root.appending(path: next.id)
    try? FileManager.default.removeItem(at: directory)
    try FileManager.default.moveItem(at: partial, to: directory)
    state = load()
    state.waiting = next.id
    save(state)
    let kept = Set([state.active, state.previous, state.waiting].compactMap { $0 } + ["state.json"])
    for name in (try? FileManager.default.contentsOfDirectory(atPath: root.path)) ?? [] where !kept.contains(name) {
      try? FileManager.default.removeItem(at: root.appending(path: name))
    }
    return next
  }
}

final class UpdatesHost: SnUpdatesSpec {
  private static func version(_ manifest: BundleManifest?) -> BundleVersion? {
    manifest.map { BundleVersion(id: $0.id, created: $0.created) }
  }

  func active() -> BundleVersion? {
    Self.version(BundleUpdates.active)
  }

  func waiting() -> BundleVersion? {
    Self.version(BundleUpdates.waiting)
  }

  @MainActor func check() async throws -> BundleVersion? {
    Self.version(try await BundleUpdates.check())
  }

  func ready() {
    BundleUpdates.ready()
  }
}
