import Foundation
@preconcurrency import UserNotifications

public enum AppGroup {
  public static let infoKey = "nativiumAppGroup"

  public static var container: URL? {
    guard let identifier = Bundle.main.object(forInfoDictionaryKey: infoKey) as? String else { return nil }
    return FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: identifier)
  }

  static var visibleMarker: URL? {
    container?.appending(path: "Nativium/visible")
  }

  public static func setVisible(_ isVisible: Bool) {
    guard let marker = visibleMarker else { return }
    if isVisible {
      try? FileManager.default.createDirectory(at: marker.deletingLastPathComponent(), withIntermediateDirectories: true)
      FileManager.default.createFile(atPath: marker.path, contents: Data(String(getpid()).utf8))
    } else {
      try? FileManager.default.removeItem(at: marker)
    }
  }

  static var isAppVisible: Bool {
    guard let marker = visibleMarker, let data = FileManager.default.contents(atPath: marker.path),
      let pid = pid_t(String(decoding: data, as: UTF8.self))
    else { return false }
    return kill(pid, 0) == 0 || errno == EPERM
  }
}

public struct NotificationDraft: Decodable, Sendable {
  public struct Button: Decodable, Sendable {
    public var action: String
    public var title: String

    public init(action: String, title: String) {
      self.action = action
      self.title = title
    }
  }

  public var id: String
  public var key: String
  public var title: String
  public var body: String
  public var isSilent: Bool
  public var requiresInteraction: Bool
  public var buttons: [Button]
  public var showAt: Double
  public var record: String

  public init(
    id: String, key: String, title: String, body: String, isSilent: Bool, requiresInteraction: Bool, buttons: [Button],
    showAt: Double, record: String
  ) {
    self.id = id
    self.key = key
    self.title = title
    self.body = body
    self.isSilent = isSilent
    self.requiresInteraction = requiresInteraction
    self.buttons = buttons
    self.showAt = showAt
    self.record = record
  }
}

public enum NotificationContents {
  public static let idKey = "nativiumNotification"
  public static let silentKey = "nativiumSilent"
  public static let keyKey = "nativiumKey"
  public static let recordKey = "nativiumRecord"
  public static let plainCategory = "nativium"

  public static func content(_ draft: NotificationDraft) async -> UNMutableNotificationContent {
    let content = UNMutableNotificationContent()
    content.title = draft.title
    content.body = draft.body
    content.sound = draft.isSilent ? nil : .default
    content.userInfo = [idKey: draft.id, silentKey: draft.isSilent, keyKey: draft.key, recordKey: draft.record]
    content.categoryIdentifier = await category(for: draft.buttons)
    if draft.requiresInteraction { content.interruptionLevel = .active }
    return content
  }

  public static func category(for buttons: [NotificationDraft.Button]) async -> String {
    let identifier =
      buttons.isEmpty
      ? plainCategory : "nativium." + buttons.map { "\($0.action)\u{1F}\($0.title)" }.joined(separator: "\u{1E}")
    let center = UNUserNotificationCenter.current()
    var categories = await center.notificationCategories()
    guard !categories.contains(where: { $0.identifier == identifier }) else { return identifier }
    let actions = buttons.map { UNNotificationAction(identifier: $0.action, title: $0.title, options: [.foreground]) }
    categories.insert(
      UNNotificationCategory(identifier: identifier, actions: actions, intentIdentifiers: [], options: [.customDismissAction]))
    center.setNotificationCategories(categories)
    return identifier
  }

  public static func shown(_ notifications: [UNNotification]) -> [(id: String, record: String)] {
    notifications.compactMap { notification in
      let info = notification.request.content.userInfo
      guard let id = info[idKey] as? String else { return nil }
      return (id, info[recordKey] as? String ?? "")
    }
  }

  public static func identifiers(of notifications: [UNNotification], keys: Set<String>) -> [String] {
    notifications.filter { notification in
      keys.contains(notification.request.identifier)
        || (notification.request.content.userInfo[keyKey] as? String).map(keys.contains) == true
    }.map(\.request.identifier)
  }
}
