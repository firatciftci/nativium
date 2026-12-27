import CryptoKit
import Foundation
import NativiumServiceExtension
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

extension UpdateStore {
  @discardableResult fileprivate func ask(_ op: String, _ more: [String: any Sendable] = [:]) throws -> UpdateAnswer? {
    let answer = try JSONDecoder().decode(UpdateAnswer?.self, from: run(op, more))
    if let error = answer?.error { throw DOMError.named(error.name, error.message) }
    return answer
  }

  fileprivate func signer(of signed: String, _ signature: String) -> Int? {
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

@MainActor enum BundleUpdates {
  private static let manifestLimit = 9 << 20
  private static let healthyAfter = Duration.seconds(10)
  private static let notes = DispatchQueue(label: "dev.nativium.updates")
  private static var store: UpdateStore?
  private static var isShown = false
  private static var isHidden = false
  private static var isDrawn = false
  private static var checking: Task<BundleVersion?, any Error>?
  private(set) static var files: URL?

  static func launch(_ app: Bundle) -> URL {
    if let files { return files }
    store = UpdateStore(app: app)
    if store != nil { Backups.exclude(AppGroup.folder) }
    let running = try? store?.ask("launch")?.folder
    store?.running = running
    if running != nil { watch() }
    let chosen = running.map { URL(filePath: $0, directoryHint: .isDirectory) } ?? app.bundleURL.appending(path: "app")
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
    guard let store, store.running != nil else { return }
    let task = BackgroundTask(named: "dev.nativium.updates")
    notes.async {
      _ = try? store.ask(op)
      Task { @MainActor in task.end() }
    }
  }

  static func ready() {
    guard store?.running != nil, !isDrawn else { return }
    isDrawn = true
    note("drawn")
    Task {
      try? await Task.sleep(for: healthyAfter)
      note("settled")
    }
  }

  private static var versions: UpdateAnswer? {
    try? store?.ask("versions")
  }

  private static func version(_ version: UpdateVersion?) -> BundleVersion? {
    version.map { BundleVersion(id: $0.id, created: $0.created) }
  }

  static var active: BundleVersion? { version(versions?.active) }

  static var waiting: BundleVersion? { version(versions?.waiting) }

  static func check() async throws -> BundleVersion? {
    if let checking { return try await checking.value }
    guard let store else { return nil }
    let task = Task { try await install(store) }
    checking = task
    defer { checking = nil }
    return try await task.value
  }

  @concurrent private static func install(_ store: UpdateStore) async throws -> BundleVersion? {
    let file = FileManager.default.temporaryDirectory.appending(path: "nativium-update-\(UUID().uuidString)")
    defer { try? FileManager.default.removeItem(at: file) }
    try await UpdateDownload.run(store.url.appending(path: "ios.json"), to: file, limit: manifestLimit)
    let envelope = String(decoding: try Data(contentsOf: file), as: UTF8.self)
    guard let opened = try store.ask("open", ["envelope": envelope]), let manifest = opened.manifest,
      let signed = opened.signed, let signature = opened.signature
    else { return nil }
    let signer = store.signer(of: signed, signature) ?? -1
    let update: [String: any Sendable] = ["manifest": manifest, "key": signer]
    defer { _ = try? store.ask("discard", update) }
    guard let files = try store.ask("accept", update)?.files else { return nil }
    for file in files {
      let target = URL(filePath: file.path)
      let copied: [String: any Sendable] = ["path": file.path, "hash": file.hash, "size": file.size]
      if let embedded = file.embedded,
        (try? FileManager.default.copyItem(at: store.embedded.appending(path: embedded), to: target)) != nil,
        try store.ask("holds", copied)?.isHeld == true
      {
        continue
      }
      try await UpdateDownload.run(store.url.appending(path: "files/\(file.hash)"), to: target, limit: file.size)
    }
    let licenses = try? String(contentsOf: store.embedded.appending(path: "licenses.json"), encoding: .utf8)
    guard let next = try store.ask("finish", update.merging(["licenses": licenses ?? ""]) { $1 }), let id = next.id,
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
