// Generated from crash-reports.native.ts by Nativium. Edits are overwritten.

import Foundation

enum CrashReason: String, NativeEnum {
  case empty = ""
  case oom = "oom"
  case unresponsive = "unresponsive"
}

struct CrashRecord: Sendable, Equatable {
  var reason: CrashReason
  var visible: Bool
  var url: String
  var data: String
  var time: Double
  var trace: String

  init(reason: CrashReason, visible: Bool, url: String, data: String, time: Double, trace: String) {
    self.reason = reason
    self.visible = visible
    self.url = url
    self.data = data
    self.time = time
    self.trace = trace
  }
}

extension CrashRecord: NativeRecord {
  init(reading r: inout NativeReader) throws {
    self.reason = try r.enumeration(CrashReason.self)
    self.visible = try r.bool()
    self.url = try r.string()
    self.data = try r.string()
    self.time = try r.f64()
    self.trace = try r.string()
  }

  func write(to w: inout NativeWriter) throws {
    w.enumeration(self.reason)
    w.bool(self.visible)
    w.string(self.url)
    w.string(self.data)
    w.f64(self.time)
    w.string(self.trace)
  }
}

@MainActor
protocol SnCrashReportsSpec: NativeModule {
  func remember(url: String, data: String) throws
  @concurrent func takeCrashes() async throws -> [CrashRecord]
}

extension SnCrashReportsSpec {
  static var nativeName: String { "sn.crashReports" }

  static var nativeHash: String { "91f00c9184ed43f5" }

  func nativeSlots() -> [NativeSlot] {
    [
    .sync { a in
      let p0 = try a.string(0)
      let p1 = try a.string(1)
      try self.remember(url: p0, data: p1)
      return .void
    },
    .async { a in
      return {
        let value = try await self.takeCrashes()
        var w = self.nativeWriter()
        try w.array(value) { (w: inout NativeWriter, x) throws in try x.write(to: &w) }
        return .bytes(w.bytes)
      }
    },
    ]
  }
}
