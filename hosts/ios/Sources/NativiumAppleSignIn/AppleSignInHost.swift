import AuthenticationServices
import Nativium
import UIKit

@MainActor
public func registerNativiumAppleSignIn() {
  registerNativeModules(AppleSignInHost.self)
}

final class AppleSignInHost: SnAppleSignInSpec {
  private var active: (controller: ASAuthorizationController, delegate: AppleSignInDelegate)?

  @concurrent func signInWithApple(request: AppleSignInRequest) async throws -> AppleSignInRecord {
    try await perform(request)
  }

  func cancel() throws {
    active?.controller.cancel()
  }

  @MainActor private func perform(_ request: AppleSignInRequest) async throws -> AppleSignInRecord {
    let apple = ASAuthorizationAppleIDProvider().createRequest()
    apple.requestedScopes = request.scopes.compactMap {
      switch $0 {
      case "name": .fullName
      case "email": .email
      default: nil
      }
    }
    if !request.state.isEmpty { apple.state = request.state }
    if !request.nonce.isEmpty { apple.nonce = request.nonce }
    active?.controller.cancel()
    guard let anchor = nativeWindow else { throw DOMError.named("NotAllowedError", "The app is not in front") }
    let controller = ASAuthorizationController(authorizationRequests: [apple])
    return try await withCheckedThrowingContinuation { continuation in
      let delegate = AppleSignInDelegate(anchor: anchor) { [weak self, weak controller] result in
        if let self, self.active?.controller === controller { self.active = nil }
        continuation.resume(with: result.flatMap(Self.record))
      }
      controller.delegate = delegate
      controller.presentationContextProvider = delegate
      active = (controller, delegate)
      controller.performRequests()
    }
  }

  private static func record(_ credential: ASAuthorizationCredential) -> Result<AppleSignInRecord, Error> {
    guard let apple = credential as? ASAuthorizationAppleIDCredential else {
      return .failure(DOMError.named("NotAllowedError", "Sign in with Apple returned another kind of credential"))
    }
    return .success(
      AppleSignInRecord(
        code: apple.authorizationCode.map { String(decoding: $0, as: UTF8.self) } ?? "",
        idToken: apple.identityToken.map { String(decoding: $0, as: UTF8.self) } ?? "",
        state: apple.state ?? "",
        email: apple.email ?? "",
        givenName: apple.fullName?.givenName ?? "",
        familyName: apple.fullName?.familyName ?? ""
      ))
  }
}

final class AppleSignInDelegate: NSObject, ASAuthorizationControllerDelegate,
  ASAuthorizationControllerPresentationContextProviding
{
  private let anchor: ASPresentationAnchor
  private var finish: ((Result<ASAuthorizationCredential, Error>) -> Void)?

  init(anchor: ASPresentationAnchor, finish: @escaping (Result<ASAuthorizationCredential, Error>) -> Void) {
    self.anchor = anchor
    self.finish = finish
  }

  func presentationAnchor(for controller: ASAuthorizationController) -> ASPresentationAnchor {
    anchor
  }

  func authorizationController(
    controller: ASAuthorizationController, didCompleteWithAuthorization authorization: ASAuthorization
  ) {
    settle(.success(authorization.credential))
  }

  func authorizationController(controller: ASAuthorizationController, didCompleteWithError error: Error) {
    let nsError = error as NSError
    let isCanceled =
      nsError.domain == ASAuthorizationError.errorDomain && nsError.code == ASAuthorizationError.Code.canceled.rawValue
    settle(
      .failure(
        DOMError.named(
          isCanceled ? "AbortError" : "NotAllowedError",
          isCanceled ? "The user canceled Sign in with Apple." : nsError.localizedDescription)))
  }

  private func settle(_ result: Result<ASAuthorizationCredential, Error>) {
    let done = finish
    finish = nil
    done?(result)
  }
}
