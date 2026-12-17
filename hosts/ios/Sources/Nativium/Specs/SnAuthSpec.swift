// Generated from auth.native.ts by Nativium. Edits are overwritten.

import Foundation

@MainActor
protocol SnAuthSpec: NativeModule {
  @concurrent func start(url: String, callback: String) async throws -> String
  func cancel() throws
  func scheme() throws -> String
}

extension SnAuthSpec {
  static var nativeName: String { "sn.auth" }

  static var nativeHash: String { "6e0333ab95b5577e" }

  func nativeSlots() -> [NativeSlot] {
    [
    .async { a in
      let p0 = try a.string(1)
      let p1 = try a.string(2)
      return {
        return .string(try await self.start(url: p0, callback: p1))
      }
    },
    .sync { a in
      try self.cancel()
      return .void
    },
    .sync { a in
      return .string(try self.scheme())
    },
    ]
  }
}
