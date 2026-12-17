import Foundation
import NativiumEngine

final class Inspector: @unchecked Sendable {
  private let lock = NSLock()
  private weak var current: SNEngine?

  var engine: SNEngine? {
    get { lock.withLock { current } }
    set { lock.withLock { current = newValue } }
  }

  func inspect(_ text: String) -> Bool {
    guard text.contains("\"channel\":\"inspect\""), let engine else { return false }
    defer { DispatchQueue.main.async { _ = engine } }
    return engine.inspect(text)
  }
}
