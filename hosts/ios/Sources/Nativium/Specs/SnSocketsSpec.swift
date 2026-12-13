// Generated from sockets.native.ts by Nativium. Edits are overwritten.

import Foundation

struct SocketOpened: Sendable, Equatable {
  var id: Double
  var `protocol`: String
  var extensions: String

  init(id: Double, protocol: String, extensions: String) {
    self.id = id
    self.`protocol` = `protocol`
    self.extensions = extensions
  }
}

extension SocketOpened: NativeRecord {
  init(reading r: inout NativeReader) throws {
    self.id = try r.f64()
    self.`protocol` = try r.string()
    self.extensions = try r.string()
  }

  func write(to w: inout NativeWriter) throws {
    w.f64(self.id)
    w.string(self.`protocol`)
    w.string(self.extensions)
  }
}

struct SocketMessage: Sendable, Equatable {
  var id: Double
  var text: String?
  var data: Data?

  init(id: Double, text: String? = nil, data: Data? = nil) {
    self.id = id
    self.text = text
    self.data = data
  }
}

extension SocketMessage: NativeRecord {
  init(reading r: inout NativeReader) throws {
    self.id = try r.f64()
    self.text = try r.optional { (r: inout NativeReader) throws in try r.string() }
    self.data = try r.optional { (r: inout NativeReader) throws in try r.buffer() }
  }

  func write(to w: inout NativeWriter) throws {
    w.f64(self.id)
    try w.optional(self.text) { (w: inout NativeWriter, x) throws in w.string(x) }
    try w.optional(self.data) { (w: inout NativeWriter, x) throws in w.buffer(x) }
  }
}

struct SocketSent: Sendable, Equatable {
  var id: Double
  var size: Double

  init(id: Double, size: Double) {
    self.id = id
    self.size = size
  }
}

extension SocketSent: NativeRecord {
  init(reading r: inout NativeReader) throws {
    self.id = try r.f64()
    self.size = try r.f64()
  }

  func write(to w: inout NativeWriter) throws {
    w.f64(self.id)
    w.f64(self.size)
  }
}

struct SocketRef: Sendable, Equatable {
  var id: Double

  init(id: Double) {
    self.id = id
  }
}

extension SocketRef: NativeRecord {
  init(reading r: inout NativeReader) throws {
    self.id = try r.f64()
  }

  func write(to w: inout NativeWriter) throws {
    w.f64(self.id)
  }
}

struct SocketClosed: Sendable, Equatable {
  var id: Double
  var code: Double
  var reason: String
  var wasClean: Bool

  init(id: Double, code: Double, reason: String, wasClean: Bool) {
    self.id = id
    self.code = code
    self.reason = reason
    self.wasClean = wasClean
  }
}

extension SocketClosed: NativeRecord {
  init(reading r: inout NativeReader) throws {
    self.id = try r.f64()
    self.code = try r.f64()
    self.reason = try r.string()
    self.wasClean = try r.bool()
  }

  func write(to w: inout NativeWriter) throws {
    w.f64(self.id)
    w.f64(self.code)
    w.string(self.reason)
    w.bool(self.wasClean)
  }
}

enum SnSocketsObservable: Sendable {
  case opened
  case received
  case sent
  case failed
  case closed
}

@MainActor
protocol SnSocketsSpec: NativeModule {
  func `open`(id: Double, url: String, protocols: [String]) throws
  func sendText(id: Double, text: String) throws
  func sendBytes(id: Double, data: RawSpan) throws
  func close(id: Double, code: Double?, reason: String) throws
  func observe(_ member: SnSocketsObservable, active: Bool)
}

extension SnSocketsSpec {
  static var nativeName: String { "sn.sockets" }

  static var nativeHash: String { "1e06d8891040bbb8" }

  func nativeSlots() -> [NativeSlot] {
    [
    .sync { a in
      var r = a.reader
      let p0 = try a.number(0)
      let p1 = try a.string(1)
      let p2 = try r.array { (r: inout NativeReader) throws in try r.string() }
      try self.`open`(id: p0, url: p1, protocols: p2)
      return .void
    },
    .sync { a in
      let p0 = try a.number(0)
      let p1 = try a.string(1)
      try self.sendText(id: p0, text: p1)
      return .void
    },
    .sync { a in
      let p0 = try a.number(0)
      try a.withSpan(1) { p1 in try self.sendBytes(id: p0, data: p1) }
      return .void
    },
    .sync { a in
      var r = a.reader
      let p0 = try a.number(0)
      let p1 = try r.optional { (r: inout NativeReader) throws in try r.f64() }
      let p2 = try a.string(1)
      try self.close(id: p0, code: p1, reason: p2)
      return .void
    },
    .event { active, _ in self.observe(.opened, active: active) },
    .event { active, _ in self.observe(.received, active: active) },
    .event { active, _ in self.observe(.sent, active: active) },
    .event { active, _ in self.observe(.failed, active: active) },
    .event { active, _ in self.observe(.closed, active: active) },
    ]
  }

  func observe(_ member: SnSocketsObservable, active: Bool) {}

  func emitOpened(_ detail: SocketOpened) {
    var w = nativeWriter()
    do {
      try detail.write(to: &w)
    } catch {
      nativeFailed(error)
      return
    }
    nativeEmit(4, w)
  }

  func emitReceived(_ detail: SocketMessage) {
    var w = nativeWriter()
    do {
      try detail.write(to: &w)
    } catch {
      nativeFailed(error)
      return
    }
    nativeEmit(5, w)
  }

  func emitSent(_ detail: SocketSent) {
    var w = nativeWriter()
    do {
      try detail.write(to: &w)
    } catch {
      nativeFailed(error)
      return
    }
    nativeEmit(6, w)
  }

  func emitFailed(_ detail: SocketRef) {
    var w = nativeWriter()
    do {
      try detail.write(to: &w)
    } catch {
      nativeFailed(error)
      return
    }
    nativeEmit(7, w)
  }

  func emitClosed(_ detail: SocketClosed) {
    var w = nativeWriter()
    do {
      try detail.write(to: &w)
    } catch {
      nativeFailed(error)
      return
    }
    nativeEmit(8, w)
  }
}
