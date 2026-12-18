import Foundation

final class Listeners<Value: Sendable>: @unchecked Sendable {
  typealias Listener = @Sendable (Value) -> Void

  private let lock = NSLock()
  private let isQueued: Bool
  private var queue: Array<Value> = []
  private var entries: Array<(owner: ObjectIdentifier, listener: Listener)> = []

  init(isQueued: Bool) {
    self.isQueued = isQueued
  }

  func listen(_ owner: AnyObject, _ next: Listener?) {
    let id = ObjectIdentifier(owner)
    lock.lock()
    entries.removeAll { $0.owner == id }
    var pending: Array<Value> = []
    if let next {
      entries.append((id, next))
      pending = queue
      queue = []
    }
    lock.unlock()
    guard let next, !pending.isEmpty else { return }
    DispatchQueue.main.async {
      for value in pending { next(value) }
    }
  }

  func deliver(_ value: Value) {
    lock.lock()
    let current = entries.last?.listener
    if current == nil, isQueued { queue.append(value) }
    lock.unlock()
    current?(value)
  }

  func broadcast(_ value: Value) {
    lock.lock()
    let all = entries.map(\.listener)
    lock.unlock()
    for listener in all { listener(value) }
  }
}
