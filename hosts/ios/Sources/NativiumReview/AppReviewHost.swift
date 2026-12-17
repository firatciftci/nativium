import Nativium
import StoreKit
import UIKit

@MainActor
public func registerNativiumReview() {
  registerNativeModules(AppReviewHost.self)
}

final class AppReviewHost: SnAppReviewSpec {
  func canRequestReview() throws -> Bool { true }

  @concurrent func requestReview() async throws {
    await MainActor.run {
      guard let scene = nativeWindow?.windowScene else { return }
      AppStore.requestReview(in: scene)
    }
  }
}
