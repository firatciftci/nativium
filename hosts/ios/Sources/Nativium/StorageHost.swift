import Foundation
import NativiumServiceExtension
import Synchronization

private final class Written: Sendable {
  let failure = Mutex<Error?>(nil)
  let done = DispatchGroup()

  init() {
    done.enter()
  }

  func finish(_ error: Error?) {
    failure.withLock { $0 = error }
    done.leave()
  }

  func check() throws {
    if let failure = failure.withLock({ $0 }) { throw failure }
  }
}

final class StorageHost: SnStorageSpec {
  private var writes: Dictionary<Double, Written> = [:]
  private var last = 0.0
  private var window: WindowState { Restoration.of(nativePage) }

  func session(origin: String) -> [String: String] {
    window.sessions[origin] ?? [:]
  }

  func setSession(origin: String, key: String, value: String?) {
    let window = window
    window.sessions[origin, default: [:]][key] = value
    window.version += 1
  }

  func clearSession(origin: String) {
    let window = window
    window.sessions[origin] = nil
    window.version += 1
  }

  func sessionVersion(origin: String) -> Double {
    window.version
  }

  @MainActor func read(origin: String, ranges: Data, limit: Double?, isReverse: Bool) async throws -> Data {
    let store = try store()
    return try await withCheckedThrowingContinuation { continuation in
      store.read(ranges, limit: limit.map { Int($0) }, isReverse: isReverse) { result in
        continuation.resume(with: result.mapError(Self.error))
      }
    }
  }

  func readNow(origin: String, ranges: RawSpan, limit: Double?, isReverse: Bool) throws -> Data {
    let answer = Mutex<Result<Data, Error>>(.success(Data()))
    let isDone = DispatchSemaphore(value: 0)
    let wanted = ranges.withUnsafeBytes { Data($0) }
    try store().read(wanted, limit: limit.map { Int($0) }, isReverse: isReverse) { result in
      answer.withLock { $0 = result.mapError(Self.error) }
      isDone.signal()
    }
    isDone.wait()
    return try answer.withLock { $0 }.get()
  }

  func write(origin: String, ops: RawSpan, isStrict: Bool) throws -> Double {
    let store = try store()
    let written = Written()
    store.write(ops.withUnsafeBytes { Data($0) }, isStrict: isStrict) { written.finish($0.map(Self.error)) }
    last += 1
    writes[last] = written
    return last
  }

  @MainActor func written(id: Double) async throws {
    guard let written = writes[id] else { return }
    await withCheckedContinuation { continuation in
      written.done.notify(queue: .main) { continuation.resume() }
    }
    try written.check()
    writes[id] = nil
  }

  func writtenNow(id: Double) throws {
    guard let written = writes.removeValue(forKey: id) else { return }
    written.done.wait()
    try written.check()
  }

  func estimate(origin: String) throws -> StoreEstimate {
    let estimate = try store().estimate()
    return StoreEstimate(
      usage: Double(estimate["usage"] as? Int ?? 0), quota: Double(estimate["quota"] as? Int ?? 0))
  }

  private func store() throws -> DataStore {
    guard let store = nativePage?.data else { throw DOMError.invalidState("no app is running") }
    return store
  }

  nonisolated static func error(_ error: Error) -> DOMError {
    switch (error as? StorageFailure)?.reason {
    case .full: .quotaExceeded(error.localizedDescription)
    case .newer: .notSupported(error.localizedDescription)
    default: .unknown(error.localizedDescription)
    }
  }
}
