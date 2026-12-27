import Foundation
import NativiumEngine
import OSLog
import SQLite3
@preconcurrency import UserNotifications

private let log = Logger(subsystem: "dev.nativium", category: "service-extension")
private let transient = unsafeBitCast(-1, to: sqlite3_destructor_type.self)

private let pushKey = "nativium:push"
private let workersKey = "nativium:service-workers"
private let fetchesKey = "nativium:background-fetch"
private let footprintKey = "nativium:extension-peak-footprint"
private let runtimePath = "/__nativium/worker-runtime.js"

public struct SharedCache: Sendable {
  let path: String

  public static let folder = AppGroup.folder.appending(path: "Engine", directoryHint: .isDirectory)

  static func all() -> [SharedCache] {
    let names = (try? FileManager.default.contentsOfDirectory(atPath: folder.path)) ?? []
    return names.filter { $0.hasSuffix(".sqlite") }.map { SharedCache(path: folder.appending(path: $0).path) }
  }

  private func rows(_ query: String, _ values: [String?], each: (OpaquePointer?) -> Void) throws {
    try StoreLock.held(path) { try run(query, values, each: each) }
  }

  private func run(_ query: String, _ values: [String?], each: (OpaquePointer?) -> Void) throws {
    _ = try StorageFormat.checked(path)
    var database: OpaquePointer?
    defer { sqlite3_close(database) }
    var code = sqlite3_open_v2(path, &database, SQLITE_OPEN_READWRITE, nil)
    guard code == SQLITE_OK else { throw StorageFailure(database, code) }
    sqlite3_busy_timeout(database, 2000)
    var statement: OpaquePointer?
    defer { sqlite3_finalize(statement) }
    code = sqlite3_prepare_v2(database, query, -1, &statement, nil)
    guard code == SQLITE_OK else { throw StorageFailure(database, code) }
    for (index, value) in values.enumerated() {
      if let value { sqlite3_bind_text(statement, Int32(index + 1), value, -1, transient) }
    }
    code = sqlite3_step(statement)
    while code == SQLITE_ROW {
      each(statement)
      code = sqlite3_step(statement)
    }
    guard code == SQLITE_DONE else { throw StorageFailure(database, code) }
  }

  func read(_ key: String) throws -> String? {
    var value: String?
    try rows("SELECT value FROM items WHERE key = ?", [key]) { row in
      value = sqlite3_column_text(row, 0).map { String(cString: $0) }
    }
    return value
  }

  func value(_ key: String) -> String? {
    do {
      return try read(key)
    } catch {
      report("reading \(key)", error)
      return nil
    }
  }

  func set(_ key: String, value: String?) {
    let query = value == nil ? "DELETE FROM items WHERE key = ?" : "INSERT OR REPLACE INTO items (key, value) VALUES (?, ?)"
    do {
      try rows(query, value == nil ? [key] : [key, value]) { _ in }
    } catch {
      report("saving \(key)", error)
    }
  }

  func report(_ action: String, _ error: any Error) {
    log.error("\(action, privacy: .public) in \(path, privacy: .public) failed: \(error.localizedDescription, privacy: .public)")
  }

  public static func swapQuery(from: String?, to: String?) -> String {
    if from == to { return "SELECT 1 WHERE ?2 IS ?3 AND (SELECT value FROM items WHERE key = ?1) IS ?2" }
    if from == nil { return "INSERT INTO items (key, value) VALUES (?1, ?3) ON CONFLICT DO NOTHING RETURNING ?2 IS NULL" }
    if to == nil { return "DELETE FROM items WHERE key = ?1 AND value = ?2 AND ?3 IS NULL RETURNING 1" }
    return "UPDATE items SET value = ?3 WHERE key = ?1 AND value = ?2 RETURNING 1"
  }

  func swap(_ key: String, from: String?, to: String?) -> Bool? {
    var isSwapped = false
    do {
      try rows(Self.swapQuery(from: from, to: to), [key, from, to]) { _ in isSwapped = true }
      return isSwapped
    } catch {
      report("saving \(key)", error)
      return nil
    }
  }
}

public enum ServiceOptions {
  public static func make(_ registration: [String: Any], local: [String: Any]) -> String? {
    guard let scope = registration["scope"] as? String, let scriptURL = registration["scriptURL"] as? String,
      let script = URL(string: scriptURL), let runtime = URL(string: runtimePath, relativeTo: script)?.absoluteString
    else { return nil }
    let origin = script.scheme.map { "\($0)://\(script.host(percentEncoded: false) ?? "")\(script.port.map { ":\($0)" } ?? "")" } ?? ""
    let version: [String: Any] = ["id": 1, "scriptURL": scriptURL, "state": "activated"]
    let settings: [String: Any] = [
      "url": scriptURL, "name": "", "type": registration["type"] as? String ?? "classic", "runtime": runtime, "port": 0,
      "languages": Locale.preferredLanguages, "intl": false, "identity": NSNull(), "platform": "ios",
      "crossOriginIsolated": false,
      "service": [
        "scope": scope, "id": 1, "permission": "granted", "worker": version,
        "client": [
          "scope": scope, "updateViaCache": registration["updateViaCache"] as? String ?? "imports", "installing": NSNull(),
          "waiting": NSNull(), "active": version,
        ],
        "local": local.merging(["origin": origin]) { first, _ in first },
      ],
    ]
    return (try? JSONSerialization.data(withJSONObject: settings)).map { String(decoding: $0, as: UTF8.self) }
  }

  public static func registrations(_ text: String?) -> [[String: Any]] {
    text.flatMap { try? JSONSerialization.jsonObject(with: Data($0.utf8)) as? [[String: Any]] } ?? []
  }

  static var app: (baseURL: String, files: String) {
    let own = Bundle.main.bundleURL
    let app = own.pathExtension == "appex" ? own.deletingLastPathComponent().deletingLastPathComponent() : own
    let bundle = Bundle(url: app)
    let files = bundle.flatMap(UpdateStore.init(app:))?.folder ?? app.appending(path: "app").path
    return (bundle?.object(forInfoDictionaryKey: "nativiumOrigin") as? String ?? "", files)
  }
}

struct PushJob {
  let cache: SharedCache
  let options: String
  let baseURL: String
  let files: String

  init?(_ info: [AnyHashable: Any]) {
    guard let body = info["nativium"] as? [String: Any] else { return nil }
    let id = body["subscription"] as? String ?? ""
    for cache in SharedCache.all() {
      guard let text = cache.value(pushKey), let list = try? JSONSerialization.jsonObject(with: Data(text.utf8)) as? [[String: Any]]
      else { continue }
      guard let subscription = list.first(where: { $0["id"] as? String == id }),
        let scope = subscription["scope"] as? String,
        let registration = ServiceOptions.registrations(cache.value(workersKey)).first(where: { $0["scope"] as? String == scope }),
        let options = ServiceOptions.make(
          registration, local: ["kind": "push", "subscription": subscription, "payload": body["payload"] as? String ?? "", "hasOriginal": true])
      else { continue }
      self.cache = cache
      self.options = options
      (baseURL, files) = ServiceOptions.app
      return
    }
    return nil
  }
}

final class ServiceBridge: NSObject, SNServiceWorkerHost, @unchecked Sendable {
  private let lock = NSLock()
  private let cache: SharedCache
  private let origin: URL?
  private let files: URL
  private let original: UNNotificationContent?
  private let body: (@Sendable (String, Int) -> Data?)?
  private var first: UNNotificationContent?
  private var finished: ((UNNotificationContent?) -> Void)?
  private var unread = Set<String>()

  init(
    cache: SharedCache, baseURL: String, files: String, original: UNNotificationContent? = nil, body: (@Sendable (String, Int) -> Data?)? = nil,
    finished: @escaping (UNNotificationContent?) -> Void
  ) {
    self.cache = cache
    origin = URL(string: baseURL)
    self.files = URL(filePath: files)
    self.original = original
    self.body = body
    self.finished = finished
  }

  func serviceShow(_ request: String, reply: @escaping @Sendable (String?) -> Void) {
    guard let draft = try? JSONDecoder().decode(NotificationDraft.self, from: Data(request.utf8)) else {
      return reply("The notification could not be shown.")
    }
    Task {
      let center = UNUserNotificationCenter.current()
      let content = await NotificationContents.content(draft) { [origin, files] url in
        await NotificationContents.download(NotificationContents.bundled(url, origin: origin, files: files) ?? url)
      }
      let replaced = NotificationContents.identifiers(of: await center.deliveredNotifications(), keys: [draft.key])
      center.removeDeliveredNotifications(withIdentifiers: replaced)
      let isFirst = lock.withLock {
        let isFirst = original != nil && first == nil && finished != nil
        if isFirst { first = content }
        return isFirst
      }
      if !isFirst {
        do {
          try await center.add(UNNotificationRequest(identifier: draft.key, content: content, trigger: nil))
        } catch {
          return reply(error.localizedDescription)
        }
      }
      reply(nil)
    }
  }

  func serviceShown(_ reply: @escaping @Sendable (String) -> Void) {
    Task {
      var list = NotificationContents.shown(await UNUserNotificationCenter.current().deliveredNotifications()).map {
        ["id": $0.id, "record": $0.record]
      }
      if let content = lock.withLock({ first }), let id = content.userInfo[NotificationContents.idKey] as? String {
        list.append(["id": id, "record": content.userInfo[NotificationContents.recordKey] as? String ?? ""])
      }
      let data = (try? JSONSerialization.data(withJSONObject: list)) ?? Data("[]".utf8)
      reply(String(decoding: data, as: UTF8.self))
    }
  }

  func serviceClose(_ keys: String) {
    guard let list = try? JSONSerialization.jsonObject(with: Data(keys.utf8)) as? [String] else { return }
    let wanted = Set(list)
    lock.lock()
    if let key = first?.userInfo[NotificationContents.keyKey] as? String, wanted.contains(key) { first = nil }
    lock.unlock()
    Task {
      let center = UNUserNotificationCenter.current()
      center.removeDeliveredNotifications(
        withIdentifiers: NotificationContents.identifiers(of: await center.deliveredNotifications(), keys: wanted))
    }
  }

  func serviceLoad(_ key: String) -> String? {
    do {
      let value = try cache.read(key)
      unread.remove(key)
      return value
    } catch {
      unread.insert(key)
      cache.report("reading \(key)", error)
      return nil
    }
  }

  func serviceSave(_ key: String, value: String?) {
    guard !unread.contains(key) else {
      return log.error("\(key, privacy: .public) isn't saved, because its stored value couldn't be read")
    }
    cache.set(key, value: value)
  }

  func serviceSwap(_ key: String, from: String?, to: String?) -> NSNumber? {
    cache.swap(key, from: from, to: to).map(NSNumber.init(value:))
  }

  func serviceFinished(_ isDone: Bool) {
    finish(isDone: isDone)
  }

  func serviceBody(_ key: String, index: Int) -> Data? {
    body?(key, index)
  }

  func finish(isDone: Bool = false) {
    lock.lock()
    let done = finished
    finished = nil
    let content = first ?? (isDone ? UNNotificationContent() : original)
    lock.unlock()
    done?(content)
  }
}

open class NativiumNotificationService: UNNotificationServiceExtension, @unchecked Sendable {
  private let lock = NSLock()
  private var worker: SNServiceWorker?
  private var bridge: ServiceBridge?

  open override func didReceive(
    _ request: UNNotificationRequest, withContentHandler contentHandler: @escaping (UNNotificationContent) -> Void
  ) {
    guard request.content.userInfo["nativium"] != nil, !AppGroup.isAppVisible else { return contentHandler(request.content) }
    serve(request.content, contentHandler: contentHandler)
  }

  public func serve(_ original: UNNotificationContent, contentHandler: @escaping (UNNotificationContent) -> Void) {
    guard let job = PushJob(original.userInfo) else { return contentHandler(original) }
    let bridge = ServiceBridge(cache: job.cache, baseURL: job.baseURL, files: job.files, original: original) { [weak self] content in
      DispatchQueue.main.async { self?.stop() }
      let peak = SNServiceWorker.peakFootprint()
      log.notice("push handled, footprint \(SNServiceWorker.footprint() / 1_048_576, privacy: .public) MB, peak \(peak / 1_048_576, privacy: .public) MB")
      job.cache.set(footprintKey, value: String(Int(peak)))
      contentHandler(content ?? original)
    }
    lock.lock()
    self.bridge = bridge
    worker = SNServiceWorker(options: job.options, baseURL: job.baseURL, files: job.files, host: bridge)
    lock.unlock()
  }

  open override func serviceExtensionTimeWillExpire() {
    lock.lock()
    let current = bridge
    lock.unlock()
    current?.finish()
  }

  private func stop() {
    lock.lock()
    let current = worker
    worker = nil
    bridge = nil
    lock.unlock()
    current?.terminate()
  }
}

public final class SyncWakes: @unchecked Sendable {
  public static let identifier = "dev.nativium.sync"
  private static let key = "nativium:sync"
  private let lock = NSLock()
  private var worker: SNServiceWorker?
  private var bridge: ServiceBridge?
  private var isStopped = false
  private var body: (@Sendable (String, Int) -> Data?)?

  public init() {}

  public static func soonest() throws -> Date? {
    let stored = SharedCache.all().map { cache in Result { try cache.read(key) } }
    let times = stored.flatMap { entries(try? $0.get()) }.map { $0["next"] as? Double ?? 0 }
    guard let time = times.min() else {
      for text in stored { _ = try text.get() }
      return nil
    }
    return Date(timeIntervalSince1970: time / 1000)
  }

  private static func entries(_ text: String?) -> [[String: Any]] {
    guard let text, let json = try? JSONSerialization.jsonObject(with: Data(text.utf8)) as? [String: Any] else { return [] }
    return ["oneShot", "periodic"].flatMap { json[$0] as? [[String: Any]] ?? [] }
  }

  public func run(completion: @escaping @Sendable () -> Void) {
    let now = Date().timeIntervalSince1970 * 1000
    var jobs: [(cache: SharedCache, options: String)] = []
    for cache in SharedCache.all() {
      let due = Self.entries(cache.value(Self.key)).filter { $0["next"] as? Double ?? 0 <= now }
      let registrations = ServiceOptions.registrations(cache.value(workersKey))
      for scope in Set(due.compactMap { $0["scope"] as? String }).sorted() {
        guard let registration = registrations.first(where: { $0["scope"] as? String == scope }),
          let options = ServiceOptions.make(registration, local: ["kind": "wake", "scope": scope])
        else { continue }
        jobs.append((cache, options))
      }
    }
    next(jobs[...], completion: completion)
  }

  public static func isHandled(_ keys: Set<String>) -> Bool {
    let stored = SharedCache.all().flatMap { ServiceOptions.registrations($0.value(fetchesKey)) }
    return !stored.contains { entry in
      keys.contains(entry["key"] as? String ?? "") && entry["recordsAvailable"] as? Bool != false
    }
  }

  public func runFetches(
    _ states: [String: Data], body: @escaping @Sendable (String, Int) -> Data?,
    completion: @escaping @Sendable () -> Void
  ) {
    self.body = body
    var jobs: [(cache: SharedCache, options: String)] = []
    for cache in SharedCache.all() {
      let stored = ServiceOptions.registrations(cache.value(fetchesKey))
      let registrations = ServiceOptions.registrations(cache.value(workersKey))
      for entry in stored where entry["isDispatched"] as? Bool != true {
        guard let key = entry["key"] as? String, let data = states[key],
          let state = try? JSONSerialization.jsonObject(with: data), let scope = entry["scope"] as? String,
          let registration = registrations.first(where: { $0["scope"] as? String == scope }),
          let options = ServiceOptions.make(
            registration, local: ["kind": "fetch", "scope": scope, "key": key, "state": state])
        else { continue }
        jobs.append((cache, options))
      }
    }
    next(jobs[...], completion: completion)
  }

  public func stop() {
    lock.lock()
    isStopped = true
    let current = bridge
    lock.unlock()
    current?.finish()
  }

  private func next(_ jobs: ArraySlice<(cache: SharedCache, options: String)>, completion: @escaping @Sendable () -> Void) {
    guard let job = jobs.first, !lock.withLock({ isStopped }) else { return completion() }
    let (baseURL, files) = ServiceOptions.app
    let bridge = ServiceBridge(cache: job.cache, baseURL: baseURL, files: files, body: body) { [weak self] _ in
      DispatchQueue.main.async {
        guard let self else { return completion() }
        self.lock.lock()
        let current = self.worker
        self.worker = nil
        self.bridge = nil
        self.lock.unlock()
        current?.terminate()
        self.next(jobs.dropFirst(), completion: completion)
      }
    }
    lock.lock()
    self.bridge = bridge
    worker = SNServiceWorker(options: job.options, baseURL: baseURL, files: files, host: bridge)
    lock.unlock()
  }
}
