// Generated from share.native.ts by Nativium. Edits are overwritten.

import Foundation

@MainActor
protocol SnShareSpec: NativeModule {
  @concurrent func share(title: String, text: String, url: String, files: [BlobRef]) async throws -> Bool
  func dismiss() throws
}

extension SnShareSpec {
  static var nativeName: String { "sn.share" }

  static var nativeHash: String { "909efcd22feab8fa" }

  func nativeSlots() -> [NativeSlot] {
    [
    .async { a in
      var r = a.reader
      let p0 = try a.string(1)
      let p1 = try a.string(2)
      let p2 = try a.string(3)
      let p3 = try r.array { (r: inout NativeReader) throws in try r.file() }
      return {
        return .bool(try await self.share(title: p0, text: p1, url: p2, files: p3))
      }
    },
    .sync { a in
      try self.dismiss()
      return .void
    },
    ]
  }
}
