import Foundation

final class StorageHost: SnStorageSpec {
  private var window: WindowState { Restoration.of(nativeView) }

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

  @MainActor func write(origin: String, ops: Data, isStrict: Bool) async throws {
    let store = try store()
    try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Void, Error>) in
      store.write(ops, isStrict: isStrict) { failure in
        if let failure { continuation.resume(throwing: Self.error(failure)) } else { continuation.resume() }
      }
    }
  }

  func estimate(origin: String) throws -> StoreEstimate {
    let estimate = try store().estimate()
    return StoreEstimate(
      usage: Double(estimate["usage"] as? Int ?? 0), quota: Double(estimate["quota"] as? Int ?? 0))
  }

  private func store() throws -> DataStore {
    guard let store = nativeView?.data else { throw DOMError.invalidState("no app is running") }
    return store
  }

  nonisolated private static func error(_ error: Error) -> DOMError {
    (error as? StorageFailure)?.isQuota == true
      ? .quotaExceeded(error.localizedDescription) : .unknown(error.localizedDescription)
  }
}
