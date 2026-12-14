// Generated from system.native.ts by Nativium. Edits are overwritten.

import Foundation

struct SystemVersion: Sendable, Equatable {
  var os: String?
  var browser: String?
  var model: String

  init(os: String? = nil, browser: String? = nil, model: String) {
    self.os = os
    self.browser = browser
    self.model = model
  }
}

extension SystemVersion: NativeRecord {
  init(reading r: inout NativeReader) throws {
    self.os = try r.optional { (r: inout NativeReader) throws in try r.string() }
    self.browser = try r.optional { (r: inout NativeReader) throws in try r.string() }
    self.model = try r.string()
  }

  func write(to w: inout NativeWriter) throws {
    try w.optional(self.os) { (w: inout NativeWriter, x) throws in w.string(x) }
    try w.optional(self.browser) { (w: inout NativeWriter, x) throws in w.string(x) }
    w.string(self.model)
  }
}

enum SnSystemObservable: Sendable {
  case online
  case languages
  case scaled
}

@MainActor
protocol SnSystemSpec: NativeModule {
  func version() throws -> SystemVersion
  func isOnline() throws -> Bool
  func scale() throws -> Double
  func wasDiscarded() throws -> Bool
  func observe(_ member: SnSystemObservable, active: Bool)
}

extension SnSystemSpec {
  static var nativeName: String { "sn.system" }

  static var nativeHash: String { "03e3d19e39d31c0c" }

  func nativeSlots() -> [NativeSlot] {
    [
    .sync { a in
      let value = try self.version()
      var w = self.nativeWriter()
      try value.write(to: &w)
      return .bytes(w.bytes)
    },
    .sync { a in
      return .bool(try self.isOnline())
    },
    .sync { a in
      return .number(try self.scale())
    },
    .sync { a in
      return .bool(try self.wasDiscarded())
    },
    .event { active, _ in self.observe(.online, active: active) },
    .event { active, _ in self.observe(.languages, active: active) },
    .event { active, _ in self.observe(.scaled, active: active) },
    ]
  }

  func observe(_ member: SnSystemObservable, active: Bool) {}

  func emitOnline(_ detail: Bool) {
    var w = nativeWriter()
    w.bool(detail)
    nativeEmit(4, w)
  }

  func emitLanguages(_ detail: [String]) {
    var w = nativeWriter()
    do {
      try w.array(detail) { (w: inout NativeWriter, x) throws in w.string(x) }
    } catch {
      nativeFailed(error)
      return
    }
    nativeEmit(5, w)
  }

  func emitScaled(_ detail: Double) {
    var w = nativeWriter()
    w.f64(detail)
    nativeEmit(6, w)
  }
}
