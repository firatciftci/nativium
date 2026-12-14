// Generated from credentials.native.ts by Nativium. Edits are overwritten.

import Foundation

@MainActor
protocol SnCredentialsSpec: NativeModule {
  @concurrent func isAvailable() async throws -> Bool
  @concurrent func create(request: String) async throws -> String
  @concurrent func get(request: String) async throws -> String
  func cancel() throws
}

extension SnCredentialsSpec {
  static var nativeName: String { "sn.credentials" }

  static var nativeHash: String { "c87094eea3ebc6ee" }

  func nativeSlots() -> [NativeSlot] {
    [
    .async { a in
      return {
        return .bool(try await self.isAvailable())
      }
    },
    .async { a in
      let p0 = try a.string(1)
      return {
        return .string(try await self.create(request: p0))
      }
    },
    .async { a in
      let p0 = try a.string(1)
      return {
        return .string(try await self.get(request: p0))
      }
    },
    .sync { a in
      try self.cancel()
      return .void
    },
    ]
  }
}
