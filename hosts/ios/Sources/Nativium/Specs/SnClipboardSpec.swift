// Generated from clipboard.native.ts by Nativium. Edits are overwritten.

import Foundation

struct ClipboardItem: Sendable, Equatable {
  var type: String
  var data: Data

  init(type: String, data: Data) {
    self.type = type
    self.data = data
  }
}

extension ClipboardItem: NativeRecord {
  init(reading r: inout NativeReader) throws {
    self.type = try r.string()
    self.data = try r.buffer()
  }

  func write(to w: inout NativeWriter) throws {
    w.string(self.type)
    w.buffer(self.data)
  }
}

@MainActor
protocol SnClipboardSpec: NativeModule {
  func write(items: [ClipboardItem]) throws
  @concurrent func read() async throws -> [ClipboardItem]?
}

extension SnClipboardSpec {
  static var nativeName: String { "sn.clipboard" }

  static var nativeHash: String { "b563a0ab68ce1167" }

  func nativeSlots() -> [NativeSlot] {
    [
    .sync { a in
      var r = a.reader
      let p0 = try r.array { (r: inout NativeReader) throws in try ClipboardItem(reading: &r) }
      try self.write(items: p0)
      return .void
    },
    .async { a in
      return {
        let value = try await self.read()
        var w = self.nativeWriter()
        try w.optional(value) { (w: inout NativeWriter, x) throws in try w.array(x) { (w: inout NativeWriter, x) throws in try x.write(to: &w) } }
        return .bytes(w.bytes)
      }
    },
    ]
  }
}
