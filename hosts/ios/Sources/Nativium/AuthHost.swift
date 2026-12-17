import NativiumEngine
import UIKit

final class AuthHost: SnAuthSpec {
  private var active: (id: Int, session: SNAuthSession, continuation: CheckedContinuation<String, Never>)?
  private var nextId = 0

  @MainActor func start(url: String, callback: String) async throws -> String {
    try cancel()
    guard let window = nativeWindow, let target = URL(string: url) else { return "" }
    let address = URL(string: callback)
    let scheme = callback.hasSuffix(":") ? String(callback.dropLast()) : nil
    let host = address?.scheme == "https" ? address?.host() : nil
    nextId += 1
    let id = nextId
    return await withCheckedContinuation { continuation in
      let session = SNAuthSession.session(url: target, scheme: scheme, host: host, path: address?.path(), window: window) { [weak self] caught in
        let value = caught?.absoluteString ?? ""
        Task { @MainActor in self?.complete(id: id, value: value) }
      }
      guard let session else { return continuation.resume(returning: "") }
      active = (id, session, continuation)
      if !session.start() { complete(id: id, value: "") }
    }
  }

  @MainActor private func complete(id: Int, value: String) {
    guard let active, active.id == id else { return }
    self.active = nil
    active.continuation.resume(returning: value)
  }

  @MainActor func cancel() throws {
    guard let active else { return }
    active.session.cancel()
    complete(id: active.id, value: "")
  }

  func scheme() throws -> String {
    "\((Bundle.main.bundleIdentifier ?? "").lowercased()).auth"
  }
}
