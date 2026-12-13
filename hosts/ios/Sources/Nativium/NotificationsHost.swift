import UIKit
@preconcurrency import UserNotifications

final class NotificationResponses: NSObject, UNUserNotificationCenterDelegate, @unchecked Sendable {
  static let shared = NotificationResponses()
  static let idKey = "nativiumNotification"
  static let silentKey = "nativiumSilent"
  static let plainCategory = "nativium"

  private let lock = NSLock()
  private var queue: [NotificationResponse] = []
  private var listener: (@Sendable (NotificationResponse) -> Void)?
  private var categories: Set<UNNotificationCategory> = [
    UNNotificationCategory(identifier: plainCategory, actions: [], intentIdentifiers: [], options: [.customDismissAction])
  ]

  func install() {
    UNUserNotificationCenter.current().delegate = self
  }

  func listen(_ next: (@Sendable (NotificationResponse) -> Void)?) {
    lock.lock()
    listener = next
    let pending = next == nil ? [] : queue
    if next != nil { queue = [] }
    lock.unlock()
    guard let next, !pending.isEmpty else { return }
    DispatchQueue.main.async {
      for response in pending { next(response) }
    }
  }

  func category(for buttons: [NotificationButton]) -> String {
    guard !buttons.isEmpty else {
      register(nil)
      return Self.plainCategory
    }
    let identifier = "nativium." + buttons.map { "\($0.action)\u{1F}\($0.title)" }.joined(separator: "\u{1E}")
    let actions = buttons.map { UNNotificationAction(identifier: $0.action, title: $0.title, options: [.foreground]) }
    register(UNNotificationCategory(identifier: identifier, actions: actions, intentIdentifiers: [], options: [.customDismissAction]))
    return identifier
  }

  private func register(_ category: UNNotificationCategory?) {
    lock.lock()
    if let category, !categories.contains(where: { $0.identifier == category.identifier }) { categories.insert(category) }
    let all = categories
    lock.unlock()
    UNUserNotificationCenter.current().setNotificationCategories(all)
  }

  private func deliver(_ response: NotificationResponse) {
    lock.lock()
    let current = listener
    if current == nil { queue.append(response) }
    lock.unlock()
    current?(response)
  }

  func userNotificationCenter(
    _ center: UNUserNotificationCenter, willPresent notification: UNNotification,
    withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void
  ) {
    let info = notification.request.content.userInfo
    if notification.request.trigger is UNPushNotificationTrigger, info["nativium"] != nil {
      PushRegistration.shared.received(info) { _ in }
      return completionHandler([])
    }
    let isSilent = info[Self.silentKey] as? Bool == true
    completionHandler(isSilent ? [.banner, .list] : [.banner, .list, .sound])
  }

  func userNotificationCenter(
    _ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse,
    withCompletionHandler completionHandler: @escaping () -> Void
  ) {
    defer { completionHandler() }
    guard let id = response.notification.request.content.userInfo[Self.idKey] as? String else { return }
    let action = response.actionIdentifier
    let isClosed = action == UNNotificationDismissActionIdentifier
    let isDefault = isClosed || action == UNNotificationDefaultActionIdentifier
    deliver(NotificationResponse(id: id, action: isDefault ? "" : action, isClosed: isClosed))
  }
}

final class NotificationsHost: SnNotificationsSpec {
  init() {
    NotificationResponses.shared.install()
  }

  deinit {
    NotificationResponses.shared.listen(nil)
  }

  private func currentStatus() -> UNAuthorizationStatus {
    let center = UNUserNotificationCenter.current()
    let semaphore = DispatchSemaphore(value: 0)
    nonisolated(unsafe) var found = UNAuthorizationStatus.notDetermined
    center.getNotificationSettings { settings in
      found = settings.authorizationStatus
      semaphore.signal()
    }
    _ = semaphore.wait(timeout: .now() + 1)
    return found
  }

  nonisolated private static func state(_ status: UNAuthorizationStatus) -> NotificationsHostPermissionState {
    switch status {
    case .authorized, .provisional, .ephemeral: .granted
    case .notDetermined: .prompt
    default: .denied
    }
  }

  func permission() throws -> String {
    switch Self.state(currentStatus()) {
    case .granted: "granted"
    case .denied: "denied"
    case .prompt: "default"
    }
  }

  func permissionState(name: NotificationsHostPermission) async -> NotificationsHostPermissionState {
    Self.state(await UNUserNotificationCenter.current().notificationSettings().authorizationStatus)
  }

  func requestPermission(name: NotificationsHostPermission) async -> NotificationsHostPermissionState {
    let center = UNUserNotificationCenter.current()
    _ = try? await center.requestAuthorization(options: [.alert, .sound, .badge])
    return Self.state(await center.notificationSettings().authorizationStatus)
  }

  func show(request: NotificationRequest) async throws {
    let content = UNMutableNotificationContent()
    content.title = request.title
    content.body = request.body
    content.sound = request.isSilent ? nil : .default
    content.userInfo = [NotificationResponses.idKey: request.id, NotificationResponses.silentKey: request.isSilent]
    content.categoryIdentifier = NotificationResponses.shared.category(for: request.buttons)
    if request.requiresInteraction { content.interruptionLevel = .active }
    let delay = (request.showAt - Date().timeIntervalSince1970 * 1000) / 1000
    let trigger = delay > 0 ? UNTimeIntervalNotificationTrigger(timeInterval: delay, repeats: false) : nil
    try await UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: request.key, content: content, trigger: trigger))
  }

  func displayed() async -> [String] {
    await UNUserNotificationCenter.current().deliveredNotifications().compactMap { $0.request.content.userInfo[NotificationResponses.idKey] as? String }
  }

  func scheduled() async -> [String] {
    await UNUserNotificationCenter.current().pendingNotificationRequests().compactMap { $0.content.userInfo[NotificationResponses.idKey] as? String }
  }

  func close(keys: [String]) throws {
    let center = UNUserNotificationCenter.current()
    center.removeDeliveredNotifications(withIdentifiers: keys)
    center.removePendingNotificationRequests(withIdentifiers: keys)
  }

  func observe(_ member: SnNotificationsObservable, active: Bool) {
    switch member {
    case .responded:
      guard active else { return NotificationResponses.shared.listen(nil) }
      let emit: @Sendable (NotificationResponse) -> Void = { [weak self] response in
        Task { @MainActor in self?.emitResponded(response) }
      }
      NotificationResponses.shared.listen(emit)
    }
  }
}
