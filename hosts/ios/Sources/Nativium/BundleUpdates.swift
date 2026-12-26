import CryptoKit
import Foundation
import NativiumCore
import UIKit

private struct UpdateFile: Decodable, Sendable {
  let path: String
  let hash: String
  let size: Int
  let embedded: String?
}

private struct UpdateVersion: Decodable, Sendable {
  let id: String
  let created: String
}

private struct UpdateAnswer: Decodable, Sendable {
  struct Failure: Decodable, Sendable {
    let name: String
    let message: String
  }

  let error: Failure?
  let folder: String?
  let manifest: String?
  let signed: String?
  let signature: String?
  let files: [UpdateFile]?
  let isHeld: Bool?
  let id: String?
  let created: String?
  let active: UpdateVersion?
  let waiting: UpdateVersion?
}

private final class UpdateDownload: NSObject, URLSessionDataDelegate, @unchecked Sendable {
  private static let session: URLSession = {
    let configuration = URLSessionConfiguration.ephemeral
    configuration.urlCache = nil
    return URLSession(configuration: configuration)
  }()

  private let url: URL
  private let file: FileHandle
  private let limit: Int
  private var size = 0
  private var failure: (any Error)?
  private var done: CheckedContinuation<Void, any Error>?

  private init(url: URL, file: FileHandle, limit: Int) {
    self.url = url
    self.file = file
    self.limit = limit
  }

  static func run(_ url: URL, to target: URL, limit: Int) async throws {
    try Data().write(to: target)
    let file = try FileHandle(forWritingTo: target)
    defer { try? file.close() }
    let download = UpdateDownload(url: url, file: file, limit: limit)
    try await withCheckedThrowingContinuation { done in
      download.done = done
      let task = session.dataTask(with: url)
      task.delegate = download
      task.resume()
    }
  }

  func urlSession(
    _ session: URLSession, dataTask: URLSessionDataTask, didReceive response: URLResponse,
    completionHandler: @escaping (URLSession.ResponseDisposition) -> Void
  ) {
    if let status = (response as? HTTPURLResponse)?.statusCode, !(200..<300).contains(status) {
      failure = DOMError.network("\(url) answered \(status)")
    }
    completionHandler(failure == nil ? .allow : .cancel)
  }

  func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
    guard failure == nil else { return }
    size += data.count
    do {
      guard size <= limit else { throw DOMError.security("\(url) is larger than the update says") }
      try file.write(contentsOf: data)
    } catch {
      failure = error
      dataTask.cancel()
    }
  }

  func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: (any Error)?) {
    let failure = failure ?? error.map { DOMError.network($0.localizedDescription) }
    if let failure { done?.resume(throwing: failure) } else { done?.resume() }
    done = nil
  }
}

@MainActor enum BundleUpdates {
  private struct Config: Sendable {
    let url: URL
    let keys: [String]
    let root: String
    let embedded: URL
    let manifest: String
    var running: String?

    @discardableResult nonisolated func ask(_ op: String, _ more: [String: any Sendable] = [:]) throws -> UpdateAnswer? {
      var request: [String: Any] = ["op": op, "root": root, "embedded": manifest, "keys": keys]
      if let running { request["running"] = running }
      request.merge(more) { $1 }
      let answer = try JSONSerialization.data(withJSONObject: request).withUnsafeBytes { bytes in
        let answer = sn_updates_run(SnStr(ptr: bytes.bindMemory(to: UInt8.self).baseAddress, len: bytes.count))
        return Data(UnsafeBufferPointer(start: answer.ptr, count: answer.len))
      }
      let decoded = try JSONDecoder().decode(UpdateAnswer?.self, from: answer)
      if let error = decoded?.error { throw DOMError.named(error.name, error.message) }
      return decoded
    }

    nonisolated func signer(of signed: String, _ signature: String) -> Int? {
      guard let bytes = Data(base64Encoded: signature),
        let ecdsa = try? P256.Signing.ECDSASignature(derRepresentation: bytes)
      else { return nil }
      return keys.firstIndex { text in
        guard let data = Data(base64Encoded: text), let key = try? P256.Signing.PublicKey(derRepresentation: data)
        else { return false }
        return key.isValidSignature(ecdsa, for: Data(signed.utf8))
      }
    }
  }

  private static let manifestLimit = 9 << 20
  private static let healthyAfter = Duration.seconds(10)
  private static let store = DispatchQueue(label: "dev.nativium.updates")
  private static var config: Config?
  private static var isShown = false
  private static var isHidden = false
  private static var isDrawn = false
  private static var checking: Task<BundleVersion?, any Error>?
  private(set) static var files: URL?

  private static func read(embedded: URL) -> Config? {
    guard let entry = Bundle.main.object(forInfoDictionaryKey: "nativiumUpdates") as? [String: Any],
      let url = (entry["url"] as? String).flatMap(URL.init(string:)), let keys = entry["publicKeys"] as? [String],
      let manifest = try? String(contentsOf: embedded.appending(path: "update.json"), encoding: .utf8)
    else { return nil }
    let root = URL.applicationSupportDirectory.appending(path: "dev.nativium.updates")
    Backups.exclude(root)
    return Config(
      url: url.hasDirectoryPath ? url : url.appending(path: ""), keys: keys, root: root.path, embedded: embedded,
      manifest: manifest)
  }

  static func launch(embedded: URL) -> URL {
    if let files { return files }
    config = read(embedded: embedded)
    let running = try? config?.ask("launch")?.folder
    config?.running = running
    if running != nil { watch() }
    let chosen = running.map { URL(filePath: $0, directoryHint: .isDirectory) } ?? embedded
    files = chosen
    return chosen
  }

  private static func watch() {
    observe(UIScene.willEnterForegroundNotification) {
      isShown = true
      if isHidden { note("shown") }
      isHidden = false
    }
    observe(UIApplication.didEnterBackgroundNotification) {
      if isDrawn { note("settled") } else if isShown { note("left") }
    }
    let task = BackgroundTask(named: "dev.nativium.updates")
    Task {
      defer { task.end() }
      try? await Task.sleep(for: .seconds(2))
      guard !isShown, UIApplication.shared.applicationState == .background else { return }
      isHidden = true
      note("hidden")
    }
  }

  private static func observe(_ name: Notification.Name, _ body: @escaping @MainActor @Sendable () -> Void) {
    NotificationCenter.default.addObserver(forName: name, object: nil, queue: .main) { _ in
      MainActor.assumeIsolated(body)
    }
  }

  private static func note(_ op: String) {
    guard let config, config.running != nil else { return }
    let task = BackgroundTask(named: "dev.nativium.updates")
    store.async {
      _ = try? config.ask(op)
      Task { @MainActor in task.end() }
    }
  }

  static func ready() {
    guard config?.running != nil, !isDrawn else { return }
    isDrawn = true
    note("drawn")
    Task {
      try? await Task.sleep(for: healthyAfter)
      note("settled")
    }
  }

  private static var versions: UpdateAnswer? {
    try? config?.ask("versions")
  }

  private static func version(_ version: UpdateVersion?) -> BundleVersion? {
    version.map { BundleVersion(id: $0.id, created: $0.created) }
  }

  static var active: BundleVersion? { version(versions?.active) }

  static var waiting: BundleVersion? { version(versions?.waiting) }

  static func check() async throws -> BundleVersion? {
    if let checking { return try await checking.value }
    guard let config else { return nil }
    let task = Task { try await install(config) }
    checking = task
    defer { checking = nil }
    return try await task.value
  }

  @concurrent private static func install(_ config: Config) async throws -> BundleVersion? {
    let file = FileManager.default.temporaryDirectory.appending(path: "nativium-update-\(UUID().uuidString)")
    defer { try? FileManager.default.removeItem(at: file) }
    try await UpdateDownload.run(config.url.appending(path: "ios.json"), to: file, limit: manifestLimit)
    let envelope = String(decoding: try Data(contentsOf: file), as: UTF8.self)
    guard let opened = try config.ask("open", ["envelope": envelope]), let manifest = opened.manifest,
      let signed = opened.signed, let signature = opened.signature
    else { return nil }
    let signer = config.signer(of: signed, signature) ?? -1
    let update: [String: any Sendable] = ["manifest": manifest, "key": signer]
    defer { _ = try? config.ask("discard", update) }
    guard let files = try config.ask("accept", update)?.files else { return nil }
    for file in files {
      let target = URL(filePath: file.path)
      let copied: [String: any Sendable] = ["path": file.path, "hash": file.hash, "size": file.size]
      if let embedded = file.embedded,
        (try? FileManager.default.copyItem(at: config.embedded.appending(path: embedded), to: target)) != nil,
        try config.ask("holds", copied)?.isHeld == true
      {
        continue
      }
      try await UpdateDownload.run(config.url.appending(path: "files/\(file.hash)"), to: target, limit: file.size)
    }
    let licenses = try? String(contentsOf: config.embedded.appending(path: "licenses.json"), encoding: .utf8)
    guard let next = try config.ask("finish", update.merging(["licenses": licenses ?? ""]) { $1 }), let id = next.id,
      let created = next.created
    else { return nil }
    return BundleVersion(id: id, created: created)
  }
}

final class UpdatesHost: SnUpdatesSpec {
  func active() -> BundleVersion? {
    BundleUpdates.active
  }

  func waiting() -> BundleVersion? {
    BundleUpdates.waiting
  }

  @MainActor func check() async throws -> BundleVersion? {
    try await BundleUpdates.check()
  }

  func ready() {
    BundleUpdates.ready()
  }
}
