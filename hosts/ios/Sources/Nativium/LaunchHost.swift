import Foundation
import UniformTypeIdentifiers

struct LaunchSource: Sendable {
  var url: URL
  var type: String
  var isScoped = false
}

struct PendingLaunch: Sendable {
  var url: URL
  var isShare = false
  var title = ""
  var text = ""
  var files: [LaunchSource] = []
  var target = ""
  var leftover: URL?
}

struct LaunchConfig {
  private struct ShareTarget: Decodable {
    var action: String
    var method: String
    var params: [String: String]
  }

  private struct FileHandler: Decodable {
    var action: String
    var types: [String]
    var extensions: [String]
  }

  let isFocusExisting: Bool
  private let web: WebAppLaunch
  private let shareJSON: String?
  private let share: ShareTarget?
  private let handlers: [FileHandler]
  private let shareScheme: String?
  private let group: String?

  init(bundle: Bundle, web: WebAppLaunch) {
    self.web = web
    isFocusExisting = bundle.object(forInfoDictionaryKey: "nativiumClientMode") as? String == "focus-existing"
    shareJSON = bundle.object(forInfoDictionaryKey: "nativiumShareTarget") as? String
    share = shareJSON.flatMap { try? JSONDecoder().decode(ShareTarget.self, from: Data($0.utf8)) }
    handlers =
      (bundle.object(forInfoDictionaryKey: "nativiumFileHandlers") as? String).flatMap {
        try? JSONDecoder().decode([FileHandler].self, from: Data($0.utf8))
      } ?? []
    shareScheme = bundle.bundleIdentifier.map { "\($0.lowercased()).share" }
    group = bundle.object(forInfoDictionaryKey: "nativiumAppGroup") as? String
  }

  func launch(for url: URL) -> PendingLaunch? {
    if let scheme = url.scheme?.lowercased(), scheme == shareScheme { return shared(url) }
    if url.isFileURL { return opened(url) }
    return web.target(for: url).map { PendingLaunch(url: $0) }
  }

  private struct SharedFile: Decodable {
    var path: String
    var type: String
  }

  private struct Shared: Decodable {
    var title: String
    var text: String
    var files: [SharedFile]
  }

  private func shared(_ url: URL) -> PendingLaunch? {
    guard let share, let group,
      let id = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?.first(where: { $0.name == "id" })?.value,
      UUID(uuidString: id) != nil,
      let container = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group)
    else { return nil }
    let folder = container.appending(path: "Shares/\(id)", directoryHint: .isDirectory)
    guard let data = try? Data(contentsOf: folder.appending(path: "share.json")),
      let found = try? JSONDecoder().decode(Shared.self, from: data),
      let action = URL(string: share.action)
    else { return nil }
    var target = action
    if share.method != "POST" {
      let pairs = [(share.params["title"], found.title), (share.params["text"], found.text)]
      let query = pairs.compactMap { name, value -> String? in
        guard let name, !name.isEmpty, !value.isEmpty else { return nil }
        return "\(Self.formEncoded(name))=\(Self.formEncoded(value))"
      }
      if !query.isEmpty, var components = URLComponents(url: action, resolvingAgainstBaseURL: false) {
        components.percentEncodedQuery = query.joined(separator: "&")
        target = components.url ?? action
      }
    }
    return PendingLaunch(
      url: target, isShare: true, title: found.title, text: found.text,
      files: found.files.map { LaunchSource(url: folder.appending(path: $0.path), type: $0.type) },
      target: shareJSON ?? "", leftover: folder)
  }

  private static let unreserved = CharacterSet(charactersIn: "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-_.!~*'() ")

  private static func formEncoded(_ value: String) -> String {
    (value.addingPercentEncoding(withAllowedCharacters: unreserved) ?? "").replacingOccurrences(of: " ", with: "+")
  }

  private func opened(_ url: URL) -> PendingLaunch? {
    let ext = url.pathExtension.lowercased()
    let type = UTType(filenameExtension: ext)?.preferredMIMEType?.lowercased() ?? ""
    let handler = handlers.first { handler in
      handler.types.contains { Self.accepts($0, type) } || handler.extensions.contains(".\(ext)")
    }
    guard let handler, let action = URL(string: handler.action) else { return nil }
    return PendingLaunch(url: action, files: [LaunchSource(url: url, type: type, isScoped: true)])
  }

  private static func accepts(_ pattern: String, _ type: String) -> Bool {
    if type.isEmpty { return false }
    if pattern == "*/*" { return true }
    if pattern.hasSuffix("/*") { return type.hasPrefix(String(pattern.dropLast())) }
    return pattern == type
  }
}

extension WindowState {
  func queue(_ launch: PendingLaunch) {
    launches.append(launch)
  }

  func focus(_ launch: PendingLaunch) {
    if let onFocus { onFocus(launch) } else { focused.append(launch) }
  }

  func takeLaunches() -> Array<PendingLaunch> {
    defer { launches.removeAll() }
    return launches
  }

  func listen(_ next: ((PendingLaunch) -> Void)?) {
    onFocus = next
    guard let next else { return }
    let waiting = focused
    focused.removeAll()
    for launch in waiting { next(launch) }
  }
}

@MainActor
enum Launches {
  private static var isStarted = false

  nonisolated static var root: URL {
    let base =
      (try? FileManager.default.url(for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true))
      ?? FileManager.default.temporaryDirectory
    let origin = "nativium-launch".addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? "launch"
    return base.appending(path: "Nativium/FileSystem/\(origin)/r", directoryHint: .isDirectory)
  }

  static func begin(isRestoring: Bool) {
    defer { isStarted = true }
    if !isStarted, !isRestoring { try? FileManager.default.removeItem(at: root) }
  }

  nonisolated static func record(_ launch: PendingLaunch) -> LaunchRecord {
    let folder = root.appending(path: UUID().uuidString, directoryHint: .isDirectory)
    var files: [LaunchFile] = []
    for source in launch.files {
      let isAccessing = source.isScoped && source.url.startAccessingSecurityScopedResource()
      defer { if isAccessing { source.url.stopAccessingSecurityScopedResource() } }
      let name = source.url.lastPathComponent.replacingOccurrences(of: "/", with: "_")
      let target = folder.appending(path: name)
      do {
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        try FileManager.default.copyItem(at: source.url, to: target)
        files.append(LaunchFile(path: "\(folder.lastPathComponent)/\(name)", name: name, type: source.type))
      } catch {
        continue
      }
    }
    if let leftover = launch.leftover { try? FileManager.default.removeItem(at: leftover) }
    return LaunchRecord(
      url: launch.url.absoluteString, isShare: launch.isShare, title: launch.title, text: launch.text, files: files,
      target: launch.target)
  }
}

final class LaunchHost: SnLaunchSpec {
  @concurrent func take() async throws -> [LaunchRecord] {
    let launches = await window().takeLaunches()
    return launches.map(Launches.record)
  }

  private func window() -> WindowState {
    Restoration.of(nativeView)
  }

  func observe(_ member: SnLaunchObservable, active: Bool) {
    switch member {
    case .focused:
      guard active else { return window().listen(nil) }
      window().listen { [weak self] launch in
        Task { @MainActor in
          let record = await Task.detached { Launches.record(launch) }.value
          self?.emitFocused(record)
        }
      }
    }
  }
}
