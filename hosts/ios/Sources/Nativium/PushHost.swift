import NativiumServiceExtension
import UIKit

final class PushRegistration: @unchecked Sendable {
  static let shared = PushRegistration()

  private let lock = NSLock()
  private var waiting: [CheckedContinuation<String, Error>] = []
  private var queue: [PushDelivery] = []
  private var finishers: [String: (UIBackgroundFetchResult) -> Void] = [:]
  private var listener: (@Sendable (PushDelivery) -> Void)?

  func register() async throws -> String {
    try await withCheckedThrowingContinuation { continuation in
      lock.lock()
      waiting.append(continuation)
      lock.unlock()
      DispatchQueue.main.async { UIApplication.shared.registerForRemoteNotifications() }
    }
  }

  private func settle(_ result: Result<String, Error>) {
    lock.lock()
    let all = waiting
    waiting = []
    lock.unlock()
    for continuation in all { continuation.resume(with: result) }
  }

  func registered(_ token: Data) {
    let hex = token.map { String(format: "%02x", $0) }.joined()
    let topic = Bundle.main.bundleIdentifier ?? ""
    settle(.success("apns:\(hex)?topic=\(topic)&environment=\(Self.environment())"))
  }

  func failed(_ error: Error) {
    settle(.failure(error))
  }

  private static func environment() -> String {
    #if targetEnvironment(simulator)
      return "development"
    #else
      guard let url = Bundle.main.url(forResource: "embedded", withExtension: "mobileprovision"),
        let data = try? Data(contentsOf: url),
        let text = String(data: data, encoding: .isoLatin1)
      else { return "production" }
      return text.range(of: "<key>aps-environment</key>\\s*<string>development</string>", options: .regularExpression) == nil
        ? "production" : "development"
    #endif
  }

  func received(_ info: [AnyHashable: Any], completion: @escaping (UIBackgroundFetchResult) -> Void) {
    guard let body = info["nativium"] as? [String: Any] else { return completion(.noData) }
    let delivery = PushDelivery(
      id: UUID().uuidString,
      subscription: body["subscription"] as? String ?? "",
      payload: body["payload"] as? String ?? ""
    )
    lock.lock()
    finishers[delivery.id] = completion
    let current = listener
    if current == nil { queue.append(delivery) }
    lock.unlock()
    current?(delivery)
  }

  func finish(_ id: String) {
    lock.lock()
    let completion = finishers.removeValue(forKey: id)
    lock.unlock()
    completion?(.newData)
  }

  func listen(_ next: (@Sendable (PushDelivery) -> Void)?) {
    lock.lock()
    listener = next
    let pending = next == nil ? [] : queue
    if next != nil { queue = [] }
    lock.unlock()
    guard let next, !pending.isEmpty else { return }
    DispatchQueue.main.async {
      for delivery in pending { next(delivery) }
    }
  }
}

final class PushHost: SnPushSpec {
  private var observers: [NSObjectProtocol] = []

  init() {
    let center = NotificationCenter.default
    AppGroup.setVisible(UIApplication.shared.applicationState == .active)
    observers = [
      center.addObserver(forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main) { _ in
        AppGroup.setVisible(true)
      },
      center.addObserver(forName: UIApplication.willResignActiveNotification, object: nil, queue: .main) { _ in
        AppGroup.setVisible(false)
      },
    ]
  }

  isolated deinit {
    for observer in observers { NotificationCenter.default.removeObserver(observer) }
    PushRegistration.shared.listen(nil)
  }

  func register() async throws -> String {
    try await PushRegistration.shared.register()
  }

  func unregister() async throws {
    await MainActor.run { UIApplication.shared.unregisterForRemoteNotifications() }
  }

  func finish(id: String) throws {
    PushRegistration.shared.finish(id)
  }

  func observe(_ member: SnPushObservable, active: Bool) {
    switch member {
    case .received:
      guard active else { return PushRegistration.shared.listen(nil) }
      let emit: @Sendable (PushDelivery) -> Void = { [weak self] delivery in
        Task { @MainActor in self?.emitReceived(delivery) }
      }
      PushRegistration.shared.listen(emit)
    }
  }
}
