import Foundation
import NativiumEngine
import OSLog
import SQLite3
@preconcurrency import UserNotifications

private let log = Logger(subsystem: "dev.nativium", category: "service-extension")
private let transient = unsafeBitCast(-1, to: sqlite3_destructor_type.self)

private let pushKey = "nativium:push"
private let workersKey = "nativium:service-workers"
private let budgetKey = "nativium:push-budget"
private let runtimePath = "/__nativium/worker-runtime.js"

struct SharedCache {
  let path: String

  static func all() -> [SharedCache] {
    guard let folder = AppGroup.container?.appending(path: "Nativium/Storage") else { return [] }
    let names = (try? FileManager.default.contentsOfDirectory(atPath: folder.path)) ?? []
    return names.filter { $0.hasSuffix("%20cache.sqlite") }.map { SharedCache(path: folder.appending(path: $0).path) }
  }

  private func open() -> OpaquePointer? {
    var handle: OpaquePointer?
    guard sqlite3_open_v2(path, &handle, SQLITE_OPEN_READWRITE, nil) == SQLITE_OK else {
      sqlite3_close(handle)
      return nil
    }
    sqlite3_busy_timeout(handle, 2000)
    return handle
  }

  func value(_ key: String) -> String? {
    guard let database = open() else { return nil }
    defer { sqlite3_close(database) }
    var statement: OpaquePointer?
    guard sqlite3_prepare_v2(database, "SELECT value FROM items WHERE key = ?", -1, &statement, nil) == SQLITE_OK else { return nil }
    defer { sqlite3_finalize(statement) }
    sqlite3_bind_text(statement, 1, key, -1, transient)
    guard sqlite3_step(statement) == SQLITE_ROW, let text = sqlite3_column_text(statement, 0) else { return nil }
    return String(cString: text)
  }

  func set(_ key: String, value: String) {
    guard let database = open() else { return }
    defer { sqlite3_close(database) }
    var statement: OpaquePointer?
    guard sqlite3_prepare_v2(database, "INSERT OR REPLACE INTO items (key, value) VALUES (?, ?)", -1, &statement, nil) == SQLITE_OK
    else { return }
    defer { sqlite3_finalize(statement) }
    sqlite3_bind_text(statement, 1, key, -1, transient)
    sqlite3_bind_text(statement, 2, value, -1, transient)
    sqlite3_step(statement)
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
      guard let subscription = list.first(where: { $0["id"] as? String == id }) ?? (list.count == 1 ? list.first : nil),
        let scope = subscription["scope"] as? String,
        let workers = cache.value(workersKey).flatMap({ try? JSONSerialization.jsonObject(with: Data($0.utf8)) as? [[String: Any]] }),
        let registration = workers.first(where: { $0["scope"] as? String == scope }),
        let scriptURL = registration["scriptURL"] as? String, let script = URL(string: scriptURL),
        let runtime = URL(string: runtimePath, relativeTo: script)?.absoluteString
      else { continue }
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
          "local": ["origin": origin, "subscription": subscription, "payload": body["payload"] as? String ?? ""],
        ],
      ]
      guard let data = try? JSONSerialization.data(withJSONObject: settings) else { continue }
      self.cache = cache
      options = String(decoding: data, as: UTF8.self)
      let own = Bundle.main.bundleURL
      let app = own.pathExtension == "appex" ? own.deletingLastPathComponent().deletingLastPathComponent() : own
      baseURL = Bundle(url: app)?.object(forInfoDictionaryKey: "nativiumOrigin") as? String ?? ""
      files = app.appending(path: "app").path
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
  private var first: UNNotificationContent?
  private var finished: ((UNNotificationContent?) -> Void)?

  init(job: PushJob, finished: @escaping (UNNotificationContent?) -> Void) {
    cache = job.cache
    origin = URL(string: job.baseURL)
    files = URL(filePath: job.files)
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
        let isFirst = first == nil && finished != nil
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

  func serviceBudget() -> String? {
    cache.value(budgetKey)
  }

  func serviceSaveBudget(_ budget: String) {
    cache.set(budgetKey, value: budget)
  }

  func serviceFinished() {
    finish()
  }

  func finish() {
    lock.lock()
    let done = finished
    finished = nil
    let content = first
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
    serve(request.content.userInfo, contentHandler: contentHandler)
  }

  public func serve(_ userInfo: [AnyHashable: Any], contentHandler: @escaping (UNNotificationContent) -> Void) {
    guard userInfo["nativium"] != nil else { return contentHandler(UNNotificationContent()) }
    guard let job = PushJob(userInfo) else { return contentHandler(UNNotificationContent()) }
    let bridge = ServiceBridge(job: job) { [weak self] content in
      DispatchQueue.main.async { self?.stop() }
      log.notice("push handled, footprint \(SNServiceWorker.footprint() / 1_048_576, privacy: .public) MB")
      contentHandler(content ?? UNNotificationContent())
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
