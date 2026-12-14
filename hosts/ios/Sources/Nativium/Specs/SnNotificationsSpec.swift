// Generated from notifications.native.ts by Nativium. Edits are overwritten.

import Foundation

enum NotificationsHostPermission: String, NativeEnum {
  case notifications = "notifications"
}

enum NotificationsHostPermissionState: String, NativeEnum {
  case granted = "granted"
  case denied = "denied"
  case prompt = "prompt"
}

struct NotificationButton: Sendable, Equatable {
  var action: String
  var title: String
  var icon: String

  init(action: String, title: String, icon: String) {
    self.action = action
    self.title = title
    self.icon = icon
  }
}

extension NotificationButton: NativeRecord {
  init(reading r: inout NativeReader) throws {
    self.action = try r.string()
    self.title = try r.string()
    self.icon = try r.string()
  }

  func write(to w: inout NativeWriter) throws {
    w.string(self.action)
    w.string(self.title)
    w.string(self.icon)
  }
}

struct NotificationRequest: Sendable, Equatable {
  var id: String
  var key: String
  var title: String
  var body: String
  var isSilent: Bool
  var isRenotify: Bool
  var icon: String
  var image: String
  var badge: String
  var vibrate: [Double]
  var buttons: [NotificationButton]
  var timestamp: Double
  var showAt: Double
  var record: String

  init(id: String, key: String, title: String, body: String, isSilent: Bool, isRenotify: Bool, icon: String, image: String, badge: String, vibrate: [Double], buttons: [NotificationButton], timestamp: Double, showAt: Double, record: String) {
    self.id = id
    self.key = key
    self.title = title
    self.body = body
    self.isSilent = isSilent
    self.isRenotify = isRenotify
    self.icon = icon
    self.image = image
    self.badge = badge
    self.vibrate = vibrate
    self.buttons = buttons
    self.timestamp = timestamp
    self.showAt = showAt
    self.record = record
  }
}

extension NotificationRequest: NativeRecord {
  init(reading r: inout NativeReader) throws {
    self.id = try r.string()
    self.key = try r.string()
    self.title = try r.string()
    self.body = try r.string()
    self.isSilent = try r.bool()
    self.isRenotify = try r.bool()
    self.icon = try r.string()
    self.image = try r.string()
    self.badge = try r.string()
    self.vibrate = try r.array { (r: inout NativeReader) throws in try r.f64() }
    self.buttons = try r.array { (r: inout NativeReader) throws in try NotificationButton(reading: &r) }
    self.timestamp = try r.f64()
    self.showAt = try r.f64()
    self.record = try r.string()
  }

  func write(to w: inout NativeWriter) throws {
    w.string(self.id)
    w.string(self.key)
    w.string(self.title)
    w.string(self.body)
    w.bool(self.isSilent)
    w.bool(self.isRenotify)
    w.string(self.icon)
    w.string(self.image)
    w.string(self.badge)
    try w.array(self.vibrate) { (w: inout NativeWriter, x) throws in w.f64(x) }
    try w.array(self.buttons) { (w: inout NativeWriter, x) throws in try x.write(to: &w) }
    w.f64(self.timestamp)
    w.f64(self.showAt)
    w.string(self.record)
  }
}

struct ShownNotification: Sendable, Equatable {
  var id: String
  var record: String

  init(id: String, record: String) {
    self.id = id
    self.record = record
  }
}

extension ShownNotification: NativeRecord {
  init(reading r: inout NativeReader) throws {
    self.id = try r.string()
    self.record = try r.string()
  }

  func write(to w: inout NativeWriter) throws {
    w.string(self.id)
    w.string(self.record)
  }
}

struct NotificationResponse: Sendable, Equatable {
  var id: String
  var action: String
  var isClosed: Bool
  var record: String

  init(id: String, action: String, isClosed: Bool, record: String) {
    self.id = id
    self.action = action
    self.isClosed = isClosed
    self.record = record
  }
}

extension NotificationResponse: NativeRecord {
  init(reading r: inout NativeReader) throws {
    self.id = try r.string()
    self.action = try r.string()
    self.isClosed = try r.bool()
    self.record = try r.string()
  }

  func write(to w: inout NativeWriter) throws {
    w.string(self.id)
    w.string(self.action)
    w.bool(self.isClosed)
    w.string(self.record)
  }
}

enum SnNotificationsObservable: Sendable {
  case responded
}

@MainActor
protocol SnNotificationsSpec: NativeModule {
  func permission() throws -> String
  @concurrent func show(request: NotificationRequest) async throws
  @concurrent func displayed() async throws -> [ShownNotification]
  @concurrent func scheduled() async throws -> [String]
  func close(keys: [String]) throws
  /// The current state of one of the spec's permissions.
  @concurrent func permissionState(name: NotificationsHostPermission) async throws -> NotificationsHostPermissionState
  /// Asks the user for one of the spec's permissions and returns the new state.
  @concurrent func requestPermission(name: NotificationsHostPermission) async throws -> NotificationsHostPermissionState
  func observe(_ member: SnNotificationsObservable, active: Bool)
}

extension SnNotificationsSpec {
  static var nativeName: String { "sn.notifications" }

  static var nativeHash: String { "95646571e8551f1e" }

  func nativeSlots() -> [NativeSlot] {
    [
    .sync { a in
      return .string(try self.permission())
    },
    .async { a in
      var r = a.reader
      let p0 = try NotificationRequest(reading: &r)
      return {
        try await self.show(request: p0)
        return .void
      }
    },
    .async { a in
      return {
        let value = try await self.displayed()
        var w = self.nativeWriter()
        try w.array(value) { (w: inout NativeWriter, x) throws in try x.write(to: &w) }
        return .bytes(w.bytes)
      }
    },
    .async { a in
      return {
        let value = try await self.scheduled()
        var w = self.nativeWriter()
        try w.array(value) { (w: inout NativeWriter, x) throws in w.string(x) }
        return .bytes(w.bytes)
      }
    },
    .sync { a in
      var r = a.reader
      let p0 = try r.array { (r: inout NativeReader) throws in try r.string() }
      try self.close(keys: p0)
      return .void
    },
    .event { active, _ in self.observe(.responded, active: active) },
    .async { a in
      let p0 = try a.enumeration(1, NotificationsHostPermission.self)
      return {
        return .number(Double(try await self.permissionState(name: p0).nativeIndex))
      }
    },
    .async { a in
      let p0 = try a.enumeration(1, NotificationsHostPermission.self)
      return {
        return .number(Double(try await self.requestPermission(name: p0).nativeIndex))
      }
    },
    ]
  }

  func observe(_ member: SnNotificationsObservable, active: Bool) {}

  func emitResponded(_ detail: NotificationResponse) {
    var w = nativeWriter()
    do {
      try detail.write(to: &w)
    } catch {
      nativeFailed(error)
      return
    }
    nativeEmit(5, w)
  }
}
