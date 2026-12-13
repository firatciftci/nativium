// Generated from updates.native.ts by Nativium. Edits are overwritten.

import Foundation

struct BundleVersion: Sendable, Equatable {
  var id: String
  var created: String

  init(id: String, created: String) {
    self.id = id
    self.created = created
  }
}

extension BundleVersion: NativeRecord {
  init(reading r: inout NativeReader) throws {
    self.id = try r.string()
    self.created = try r.string()
  }

  func write(to w: inout NativeWriter) throws {
    w.string(self.id)
    w.string(self.created)
  }
}

@MainActor
protocol SnUpdatesSpec: NativeModule {
  func active() throws -> BundleVersion?
  func waiting() throws -> BundleVersion?
  @concurrent func check() async throws -> BundleVersion?
  func ready() throws
}

extension SnUpdatesSpec {
  static var nativeName: String { "sn.updates" }

  static var nativeHash: String { "9185f76e6d3e42b9" }

  func nativeSlots() -> [NativeSlot] {
    [
    .sync { a in
      let value = try self.active()
      var w = self.nativeWriter()
      try w.optional(value) { (w: inout NativeWriter, x) throws in try x.write(to: &w) }
      return .bytes(w.bytes)
    },
    .sync { a in
      let value = try self.waiting()
      var w = self.nativeWriter()
      try w.optional(value) { (w: inout NativeWriter, x) throws in try x.write(to: &w) }
      return .bytes(w.bytes)
    },
    .async { a in
      return {
        let value = try await self.check()
        var w = self.nativeWriter()
        try w.optional(value) { (w: inout NativeWriter, x) throws in try x.write(to: &w) }
        return .bytes(w.bytes)
      }
    },
    .sync { a in
      try self.ready()
      return .void
    },
    ]
  }
}
