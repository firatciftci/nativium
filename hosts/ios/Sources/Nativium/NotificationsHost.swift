import NativiumServiceExtension
import UIKit
@preconcurrency import UserNotifications

final class NotificationResponses: NSObject, UNUserNotificationCenterDelegate, @unchecked Sendable {
  static let shared = NotificationResponses()

  private let lock = NSLock()
  private var queue: [NotificationResponse] = []
  private var listener: (@Sendable (NotificationResponse) -> Void)?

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
    let isSilent = info[NotificationContents.silentKey] as? Bool == true
    completionHandler(isSilent ? [.banner, .list] : [.banner, .list, .sound])
  }

  func userNotificationCenter(
    _ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse,
    withCompletionHandler completionHandler: @escaping () -> Void
  ) {
    defer { completionHandler() }
    let info = response.notification.request.content.userInfo
    guard let id = info[NotificationContents.idKey] as? String else { return }
    let action = response.actionIdentifier
    let isClosed = action == UNNotificationDismissActionIdentifier
    let isDefault = isClosed || action == UNNotificationDefaultActionIdentifier
    deliver(
      NotificationResponse(
        id: id, action: isDefault ? "" : action, isClosed: isClosed, record: info[NotificationContents.recordKey] as? String ?? ""))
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
    let icon = await local(request.icon)
    let image = await local(request.image)
    let content = await NotificationContents.content(
      NotificationDraft(
        id: request.id, key: request.key, title: request.title, body: request.body, isSilent: request.isSilent,
        icon: icon, image: image, buttons: request.buttons.map { .init(action: $0.action, title: $0.title) },
        showAt: request.showAt, record: request.record),
      load: { (try? await Downloads.shared.data($0)).flatMap(NotificationContents.temporary) })
    let delay = (request.showAt - Date().timeIntervalSince1970 * 1000) / 1000
    let trigger = delay > 0 ? UNTimeIntervalNotificationTrigger(timeInterval: delay, repeats: false) : nil
    try await UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: request.key, content: content, trigger: trigger))
  }

  @MainActor private func local(_ text: String) -> String {
    URL(string: text).flatMap { nativeView?.bundled($0) }?.absoluteString ?? text
  }

  func displayed() async -> [ShownNotification] {
    NotificationContents.shown(await UNUserNotificationCenter.current().deliveredNotifications()).map {
      ShownNotification(id: $0.id, record: $0.record)
    }
  }

  func scheduled() async -> [String] {
    await UNUserNotificationCenter.current().pendingNotificationRequests().compactMap {
      $0.content.userInfo[NotificationContents.idKey] as? String
    }
  }

  func close(keys: [String]) throws {
    let center = UNUserNotificationCenter.current()
    center.removePendingNotificationRequests(withIdentifiers: keys)
    center.getDeliveredNotifications { delivered in
      center.removeDeliveredNotifications(withIdentifiers: NotificationContents.identifiers(of: delivered, keys: Set(keys)))
    }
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
