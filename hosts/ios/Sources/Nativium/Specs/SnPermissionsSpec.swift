// Generated from permissions.native.ts by Nativium. Edits are overwritten.

import Foundation

@MainActor
protocol SnPermissionsSpec: NativeModule {
  @concurrent func openSettings() async throws
}

extension SnPermissionsSpec {
  static var nativeName: String { "sn.permissions" }

  static var nativeHash: String { "e0268493e94d329d" }

  func nativeSlots() -> [NativeSlot] {
    [
    .async { a in
      return {
        try await self.openSettings()
        return .void
      }
    },
    ]
  }
}
