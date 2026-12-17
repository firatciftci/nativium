// Generated from identity.native.ts by Nativium. Edits are overwritten.

import Foundation

@MainActor
protocol SnIdentitySpec: NativeModule {
  @concurrent func choose(request: String) async throws -> Double
  @concurrent func signIn(url: String) async throws -> String
  func cancel() throws
}

extension SnIdentitySpec {
  static var nativeName: String { "sn.identity" }

  static var nativeHash: String { "ea77deefc3afa725" }

  func nativeSlots() -> [NativeSlot] {
    [
    .async { a in
      let p0 = try a.string(1)
      return {
        return .number(try await self.choose(request: p0))
      }
    },
    .async { a in
      let p0 = try a.string(1)
      return {
        return .string(try await self.signIn(url: p0))
      }
    },
    .sync { a in
      try self.cancel()
      return .void
    },
    ]
  }
}
