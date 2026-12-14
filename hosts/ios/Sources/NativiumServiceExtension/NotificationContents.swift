import Foundation
import ImageIO
import UniformTypeIdentifiers
@preconcurrency import UserNotifications

public enum AppGroup {
  public static let infoKey = "nativiumAppGroup"

  public static var container: URL? {
    guard let identifier = Bundle.main.object(forInfoDictionaryKey: infoKey) as? String else { return nil }
    return FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: identifier)?
      .appending(path: "Library", directoryHint: .isDirectory)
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
  public var icon: String
  public var image: String
  public var buttons: [Button]
  public var showAt: Double
  public var record: String

  public init(
    id: String, key: String, title: String, body: String, isSilent: Bool, icon: String, image: String, buttons: [Button],
    showAt: Double, record: String
  ) {
    self.id = id
    self.key = key
    self.title = title
    self.body = body
    self.isSilent = isSilent
    self.icon = icon
    self.image = image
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

  public static func content(_ draft: NotificationDraft, load: @Sendable (URL) async -> Data?) async
    -> UNMutableNotificationContent
  {
    let content = UNMutableNotificationContent()
    content.title = draft.title
    content.body = draft.body
    content.sound = draft.isSilent ? nil : .default
    content.userInfo = [idKey: draft.id, silentKey: draft.isSilent, keyKey: draft.key, recordKey: draft.record]
    content.categoryIdentifier = await category(for: draft.buttons)
    let (source, box) = draft.image.isEmpty ? (draft.icon, CGSize(width: 320, height: 320)) : (draft.image, CGSize(width: 1800, height: 900))
    if let url = URL(string: source), !source.isEmpty, let data = await load(url), let attachment = attachment(data, fitting: box) {
      content.attachments = [attachment]
    }
    return content
  }

  static func bundled(_ url: URL, origin: URL?, files: URL) -> URL? {
    guard let origin, url.scheme == origin.scheme, url.host == origin.host, url.port == origin.port else { return nil }
    let file = files.appending(path: String(url.path.drop { $0 == "/" })).standardized
    guard file.path.hasPrefix(files.standardized.path + "/"), FileManager.default.fileExists(atPath: file.path) else { return nil }
    return file
  }

  public static func download(_ url: URL) async -> Data? {
    try? await URLSession.shared.data(for: URLRequest(url: url, timeoutInterval: 90)).0
  }

  static func attachment(_ data: Data, fitting box: CGSize) -> UNNotificationAttachment? {
    guard let source = CGImageSourceCreateWithData(data as CFData, nil),
      let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
      let width = properties[kCGImagePropertyPixelWidth] as? CGFloat,
      let height = properties[kCGImagePropertyPixelHeight] as? CGFloat, width > 0, height > 0
    else { return nil }
    let scale = min(1, box.width / width, box.height / height)
    let options: [CFString: Any] = [
      kCGImageSourceCreateThumbnailFromImageAlways: true,
      kCGImageSourceCreateThumbnailWithTransform: true,
      kCGImageSourceThumbnailMaxPixelSize: max(1, (max(width, height) * scale).rounded()),
    ]
    guard let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) else { return nil }
    let file = FileManager.default.temporaryDirectory.appending(path: "\(UUID().uuidString).png")
    guard let destination = CGImageDestinationCreateWithURL(file as CFURL, UTType.png.identifier as CFString, 1, nil) else {
      return nil
    }
    CGImageDestinationAddImage(destination, image, nil)
    guard CGImageDestinationFinalize(destination) else { return nil }
    return try? UNNotificationAttachment(identifier: "image", url: file)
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
