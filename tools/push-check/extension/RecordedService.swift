import Foundation
import NativiumServiceExtension
import UserNotifications

final class RecordedService: NativiumNotificationService, @unchecked Sendable {
  private static let file = (Bundle.main.infoDictionary?["nativiumAppGroup"] as? String)
    .flatMap { FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: $0) }?
    .appending(path: "Library/push-check.log")

  private static func record(_ event: String, _ id: String, _ detail: String = "") {
    guard let file, let line = try? JSONSerialization.data(withJSONObject: [event, id, detail]) else { return }
    let old = (try? Data(contentsOf: file)) ?? Data()
    try? (old + line + Data("\n".utf8)).write(to: file)
  }

  private var id = ""

  override func didReceive(_ request: UNNotificationRequest, withContentHandler contentHandler: @escaping (UNNotificationContent) -> Void) {
    let id = request.identifier
    self.id = id
    Self.record("started", id, request.content.body)
    let isRead = DispatchSemaphore(value: 0)
    UNUserNotificationCenter.current().getDeliveredNotifications { shown in
      let titles = shown.map { "\($0.request.content.title)|\($0.request.content.body)" }
      Self.record("found in Notification Center", id, titles.joined(separator: ", "))
      isRead.signal()
    }
    _ = isRead.wait(timeout: .now() + 5)
    super.didReceive(request) { content in
      Self.record("answered", id, "\(content.title)|\(content.body)")
      contentHandler(content)
    }
  }

  override func serviceExtensionTimeWillExpire() {
    Self.record("ran out of time", id)
    super.serviceExtensionTimeWillExpire()
  }
}
