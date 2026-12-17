import StoreKit
import UIKit

final class AppReviewHost: SnAppReviewSpec {
  func canRequestReview() throws -> Bool { true }

  @concurrent func requestReview() async throws {
    await MainActor.run {
      guard let scene = nativeView?.window?.windowScene else { return }
      AppStore.requestReview(in: scene)
    }
  }
}
