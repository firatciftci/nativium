// Generated from app-review.native.ts by Nativium. Edits are overwritten.

import Foundation
import Nativium

@MainActor
protocol SnAppReviewSpec: NativeModule {
  func canRequestReview() throws -> Bool
  @concurrent func requestReview() async throws
}

extension SnAppReviewSpec {
  static var nativeName: String { "sn.appReview" }

  static var nativeHash: String { "ad0b86eb83081f74" }

  func nativeSlots() -> [NativeSlot] {
    [
    .sync { a in
      return .bool(try self.canRequestReview())
    },
    .async { a in
      return {
        try await self.requestReview()
        return .void
      }
    },
    ]
  }
}
