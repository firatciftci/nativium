// Generated from secure-storage.native.ts by Nativium. Edits are overwritten.

import Foundation

@MainActor
protocol SnSecureStorageSpec: NativeModule {
  @concurrent func get(key: String, prompt: String) async throws -> String?
  @concurrent func set(key: String, value: String, isProtected: Bool) async throws
  @concurrent func delete(key: String) async throws
  func canAuthenticate() throws -> Bool
}

extension SnSecureStorageSpec {
  static var nativeName: String { "sn.secureStorage" }

  static var nativeHash: String { "43dc40b1cf14dacc" }

  func nativeSlots() -> [NativeSlot] {
    [
    .async { a in
      let p0 = try a.string(1)
      let p1 = try a.string(2)
      return {
        let value = try await self.get(key: p0, prompt: p1)
        var w = self.nativeWriter()
        try w.optional(value) { (w: inout NativeWriter, x) throws in w.string(x) }
        return .bytes(w.bytes)
      }
    },
    .async { a in
      let p0 = try a.string(1)
      let p1 = try a.string(2)
      let p2 = try a.bool(3)
      return {
        try await self.set(key: p0, value: p1, isProtected: p2)
        return .void
      }
    },
    .async { a in
      let p0 = try a.string(1)
      return {
        try await self.delete(key: p0)
        return .void
      }
    },
    .sync { a in
      return .bool(try self.canAuthenticate())
    },
    ]
  }
}
