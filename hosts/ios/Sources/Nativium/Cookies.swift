import Foundation
import NativiumServiceExtension
import OSLog
import Synchronization
import WebKit

private let log = Logger(subsystem: "dev.nativium", category: "cookies")

private struct CookieKey: Hashable, Codable {
  let name: String
  let domain: String
  let path: String

  init(_ cookie: HTTPCookie) {
    name = cookie.name
    domain = cookie.domain
    path = cookie.path
  }
}

private func keyed(_ cookies: Array<HTTPCookie>) -> Dictionary<CookieKey, HTTPCookie> {
  var out: Dictionary<CookieKey, HTTPCookie> = [:]
  for cookie in cookies { out[CookieKey(cookie)] = cookie }
  return out
}

private func isSame(_ left: HTTPCookie?, _ right: HTTPCookie) -> Bool {
  guard let left else { return false }
  return left.value == right.value && left.expiresDate == right.expiresDate && left.isSecure == right.isSecure
    && left.isHTTPOnly == right.isHTTPOnly && left.sameSitePolicy == right.sameSitePolicy
}

final class CookieCopy: Sendable {
  static let shared = CookieCopy()

  private struct Format: Decodable {
    var format: Int
  }

  private struct Saved: Codable {
    var format = StorageFormat.current
    var cookies: Array<Data> = []
    var removed: Dictionary<CookieKey, Date> = [:]
  }

  private static let file = URL.libraryDirectory.appending(path: "Cookies/nativium.plist")
  private static let removalsKept: TimeInterval = 60
  private let queue = DispatchQueue(label: "dev.nativium.cookies", qos: .userInitiated)
  private let isScheduled = Mutex(false)
  private let state = Mutex<(kept: Dictionary<CookieKey, HTTPCookie>, removed: Dictionary<CookieKey, Date>)>(([:], [:]))

  private init() {
    restore()
    NotificationCenter.default.addObserver(
      forName: .NSHTTPCookieManagerCookiesChanged, object: HTTPCookieStorage.shared, queue: nil
    ) { [self] _ in schedule() }
    schedule()
  }

  private func schedule() {
    let isFirst = isScheduled.withLock { isScheduled in
      defer { isScheduled = true }
      return !isScheduled
    }
    if isFirst { queue.async { self.write() } }
  }

  func save() {
    queue.sync { write() }
  }

  private func restore() {
    guard let data = try? Data(contentsOf: Self.file) else { return }
    do {
      try StorageFormat.check((try? PropertyListDecoder().decode(Format.self, from: data))?.format ?? 0)
    } catch {
      log.error("the copy of the cookies is deleted: \(error.localizedDescription, privacy: .public)")
      try? FileManager.default.removeItem(at: Self.file)
      return
    }
    guard
      let saved = try? PropertyListDecoder().decode(Saved.self, from: data)
    else { return }
    let jar = HTTPCookieStorage.shared
    let present = keyed(jar.cookies ?? [])
    for cookie in saved.cookies.compactMap(Self.cookie) where (cookie.expiresDate ?? .distantPast) > Date() {
      if !isSame(present[CookieKey(cookie)], cookie) { jar.setCookie(cookie) }
    }
    var removed: Dictionary<CookieKey, Date> = [:]
    for key in saved.removed.keys {
      guard let cookie = present[key] else { continue }
      jar.deleteCookie(cookie)
      removed[key] = Date()
    }
    state.withLock { [removed] in $0.removed = removed }
  }

  private func write() {
    isScheduled.withLock { $0 = false }
    let now = Date()
    let present = keyed((HTTPCookieStorage.shared.cookies ?? []).filter { !$0.isSessionOnly })
    let saved: Saved? = state.withLock { state in
      let isUnchanged =
        present.count == state.kept.count && present.allSatisfy { isSame(state.kept[$0.key], $0.value) }
      guard !isUnchanged else { return nil }
      for key in state.kept.keys where present[key] == nil { state.removed[key] = now }
      state.removed = state.removed.filter { present[$0.key] == nil && now.timeIntervalSince($0.value) < Self.removalsKept }
      state.kept = present
      return Saved(cookies: present.values.compactMap(Self.data), removed: state.removed)
    }
    guard let saved else { return }
    let encoder = PropertyListEncoder()
    encoder.outputFormat = .binary
    do {
      try FileManager.default.createDirectory(
        at: Self.file.deletingLastPathComponent(), withIntermediateDirectories: true)
      try encoder.encode(saved).write(to: Self.file, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
    } catch {
      try? FileManager.default.removeItem(at: Self.file)
    }
  }

  private static func data(_ cookie: HTTPCookie) -> Data? {
    let properties = Dictionary(
      uniqueKeysWithValues: (cookie.properties ?? [:]).map { ($0.key.rawValue, ($0.value as? URL)?.absoluteString ?? $0.value) })
    return try? PropertyListSerialization.data(fromPropertyList: properties, format: .binary, options: 0)
  }

  private static func cookie(_ data: Data) -> HTTPCookie? {
    guard let properties = try? PropertyListSerialization.propertyList(from: data, format: nil) as? Dictionary<String, Any>
    else { return nil }
    return HTTPCookie(
      properties: Dictionary(uniqueKeysWithValues: properties.map { (HTTPCookiePropertyKey($0.key), $0.value) }))
  }
}

@MainActor
final class CookieSync: NSObject, WKHTTPCookieStoreObserver {
  static let shared = CookieSync()

  private let jar = HTTPCookieStorage.shared
  private var store: WKHTTPCookieStore { WKWebsiteDataStore.default().httpCookieStore }
  private var jarCookies: Dictionary<CookieKey, HTTPCookie> = [:]
  private var webCookies: Dictionary<CookieKey, HTTPCookie> = [:]
  private var pending: Task<Void, Never>?
  private var notice: (any NSObjectProtocol)?

  func ready() async {
    if notice == nil { start() }
    await pending?.value
  }

  private func start() {
    notice = NotificationCenter.default.addObserver(
      forName: .NSHTTPCookieManagerCookiesChanged, object: jar, queue: .main
    ) { _ in
      MainActor.assumeIsolated { CookieSync.shared.jarChanged() }
    }
    store.add(self)
    jarCookies = keyed(jar.cookies ?? [])
    enqueue { sync in
      let web = keyed(await sync.store.allCookies())
      sync.webCookies = web
      for (key, cookie) in web where sync.jarCookies[key] == nil { sync.jar.setCookie(cookie) }
      for (key, cookie) in sync.jarCookies where !isSame(web[key], cookie) {
        await sync.store.setCookie(cookie)
      }
    }
  }

  nonisolated func cookiesDidChange(in cookieStore: WKHTTPCookieStore) {
    Task { @MainActor in CookieSync.shared.webChanged() }
  }

  private func jarChanged() {
    let now = keyed(jar.cookies ?? [])
    let previous = jarCookies
    jarCookies = now
    enqueue { sync in
      for (key, cookie) in now where !isSame(previous[key], cookie) && !isSame(sync.webCookies[key], cookie) {
        sync.webCookies[key] = cookie
        await sync.store.setCookie(cookie)
      }
      for (key, cookie) in previous where now[key] == nil && sync.webCookies[key] != nil {
        sync.webCookies[key] = nil
        await sync.store.deleteCookie(cookie)
      }
    }
  }

  private func webChanged() {
    enqueue { sync in
      let now = keyed(await sync.store.allCookies())
      let previous = sync.webCookies
      sync.webCookies = now
      for (key, cookie) in now where !isSame(previous[key], cookie) && !isSame(sync.jarCookies[key], cookie) {
        sync.jar.setCookie(cookie)
      }
      for (key, cookie) in previous where now[key] == nil && isSame(sync.jarCookies[key], cookie) {
        sync.jar.deleteCookie(cookie)
      }
    }
  }

  private func enqueue(_ work: @escaping @MainActor (CookieSync) async -> Void) {
    let previous = pending
    pending = Task { @MainActor in
      await previous?.value
      await work(self)
    }
  }
}
