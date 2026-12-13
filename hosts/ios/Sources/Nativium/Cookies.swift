import Foundation
import WebKit

@MainActor
final class CookieSync: NSObject, WKHTTPCookieStoreObserver {
  static let shared = CookieSync()

  private struct Key: Hashable {
    let name: String
    let domain: String
    let path: String

    init(_ cookie: HTTPCookie) {
      name = cookie.name
      domain = cookie.domain
      path = cookie.path
    }
  }

  private let jar = HTTPCookieStorage.shared
  private var store: WKHTTPCookieStore { WKWebsiteDataStore.default().httpCookieStore }
  private var jarCookies: Dictionary<Key, HTTPCookie> = [:]
  private var webCookies: Dictionary<Key, HTTPCookie> = [:]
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
    jarCookies = Self.index(jar.cookies ?? [])
    enqueue { sync in
      let web = Self.index(await sync.store.allCookies())
      sync.webCookies = web
      for (key, cookie) in web where sync.jarCookies[key] == nil { sync.jar.setCookie(cookie) }
      for (key, cookie) in sync.jarCookies where !Self.same(web[key], cookie) {
        await sync.store.setCookie(cookie)
      }
    }
  }

  nonisolated func cookiesDidChange(in cookieStore: WKHTTPCookieStore) {
    Task { @MainActor in CookieSync.shared.webChanged() }
  }

  private func jarChanged() {
    let now = Self.index(jar.cookies ?? [])
    let previous = jarCookies
    jarCookies = now
    enqueue { sync in
      for (key, cookie) in now where !Self.same(previous[key], cookie) && !Self.same(sync.webCookies[key], cookie) {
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
      let now = Self.index(await sync.store.allCookies())
      let previous = sync.webCookies
      sync.webCookies = now
      for (key, cookie) in now where !Self.same(previous[key], cookie) && !Self.same(sync.jarCookies[key], cookie) {
        sync.jar.setCookie(cookie)
      }
      for (key, cookie) in previous where now[key] == nil && Self.same(sync.jarCookies[key], cookie) {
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

  private static func index(_ cookies: Array<HTTPCookie>) -> Dictionary<Key, HTTPCookie> {
    var out: Dictionary<Key, HTTPCookie> = [:]
    for cookie in cookies { out[Key(cookie)] = cookie }
    return out
  }

  private static func same(_ left: HTTPCookie?, _ right: HTTPCookie) -> Bool {
    guard let left else { return false }
    return left.value == right.value && left.expiresDate == right.expiresDate && left.isSecure == right.isSecure
      && left.isHTTPOnly == right.isHTTPOnly && left.sameSitePolicy == right.sameSitePolicy
  }
}
