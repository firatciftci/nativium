import AuthenticationServices
import Nativium
import UIKit

@MainActor
public func registerNativiumCredentials() {
  registerNativeModules(CredentialsHost.self)
}

final class CredentialsHost: SnCredentialsSpec {
  private var active: (controller: ASAuthorizationController, delegate: CredentialsDelegate)?

  @concurrent func isAvailable() async throws -> Bool {
    true
  }

  @concurrent func create(request: String) async throws -> String {
    try await perform(request, isCreate: true)
  }

  @concurrent func get(request: String) async throws -> String {
    try await perform(request, isCreate: false)
  }

  func cancel() throws {
    active?.controller.cancel()
  }

  @concurrent func receiveOtp() async throws -> OtpReceipt {
    OtpReceipt(status: .unavailable, message: "")
  }

  func stopOtp() throws {}

  @concurrent func googleIdToken(clientId: String, nonce: String, isAutoSelect: Bool, isAuthorizedOnly: Bool)
    async throws -> String
  {
    throw DOMError.named("NotSupportedError", "")
  }

  @MainActor private func perform(_ text: String, isCreate: Bool) async throws -> String {
    guard let json = try JSONSerialization.jsonObject(with: Data(text.utf8)) as? [String: Any],
      let options = json["publicKey"] as? [String: Any]
    else { throw DOMError.named("NotAllowedError", "") }
    let requests = isCreate ? Self.registrations(options) : Self.assertions(options)
    guard !requests.isEmpty else { throw DOMError.named("NotAllowedError", "") }
    active?.controller.cancel()
    let controller = ASAuthorizationController(authorizationRequests: requests)
    guard let anchor = nativeWindow else { throw DOMError.named("NotAllowedError", "The app is not in front") }
    return try await withCheckedThrowingContinuation { continuation in
      let delegate = CredentialsDelegate(anchor: anchor) { [weak self, weak controller] result in
        if let self, self.active?.controller === controller { self.active = nil }
        continuation.resume(with: result.flatMap { Self.response($0, options: options) })
      }
      controller.delegate = delegate
      controller.presentationContextProvider = delegate
      active = (controller, delegate)
      if json["mediation"] as? String == "conditional" {
        controller.performAutoFillAssistedRequests()
      } else {
        controller.performRequests()
      }
    }
  }

  private static func bytes(_ text: Any?) -> Data {
    guard var value = text as? String else { return Data() }
    value = value.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
    value += String(repeating: "=", count: (4 - value.count % 4) % 4)
    return Data(base64Encoded: value) ?? Data()
  }

  private static func text(_ data: Data) -> String {
    data.base64EncodedString().replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_")
      .replacingOccurrences(of: "=", with: "")
  }

  private static func ids(_ list: Any?) -> [Data] {
    (list as? [[String: Any]] ?? []).map { bytes($0["id"]) }
  }

  @MainActor private static func registrations(_ options: [String: Any]) -> [ASAuthorizationRequest] {
    let rp = options["rp"] as? [String: Any] ?? [:]
    let user = options["user"] as? [String: Any] ?? [:]
    let selection = options["authenticatorSelection"] as? [String: Any] ?? [:]
    let rpId = rp["id"] as? String ?? ""
    let challenge = bytes(options["challenge"])
    let name = user["name"] as? String ?? ""
    let displayName = user["displayName"] as? String ?? ""
    let userID = bytes(user["id"])
    let verification = ASAuthorizationPublicKeyCredentialUserVerificationPreference(
      rawValue: selection["userVerification"] as? String ?? "preferred")
    let attestation = ASAuthorizationPublicKeyCredentialAttestationKind(rawValue: options["attestation"] as? String ?? "none")
    let excluded = ids(options["excludeCredentials"])
    let attachment = selection["authenticatorAttachment"] as? String
    var requests: [ASAuthorizationRequest] = []
    if attachment != "cross-platform" {
      let request = ASAuthorizationPlatformPublicKeyCredentialProvider(relyingPartyIdentifier: rpId)
        .createCredentialRegistrationRequest(challenge: challenge, name: name, userID: userID)
      request.displayName = displayName
      request.userVerificationPreference = verification
      request.attestationPreference = attestation
      request.excludedCredentials = excluded.map { ASAuthorizationPlatformPublicKeyCredentialDescriptor(credentialID: $0) }
      requests.append(request)
    }
    if attachment != "platform" {
      let request = ASAuthorizationSecurityKeyPublicKeyCredentialProvider(relyingPartyIdentifier: rpId)
        .createCredentialRegistrationRequest(challenge: challenge, displayName: displayName, name: name, userID: userID)
      request.credentialParameters = (options["pubKeyCredParams"] as? [[String: Any]] ?? []).compactMap {
        ($0["alg"] as? Int).map { ASAuthorizationPublicKeyCredentialParameters(algorithm: ASCOSEAlgorithmIdentifier(rawValue: $0)) }
      }
      request.residentKeyPreference = ASAuthorizationPublicKeyCredentialResidentKeyPreference(
        rawValue: selection["residentKey"] as? String ?? "discouraged")
      request.userVerificationPreference = verification
      request.attestationPreference = attestation
      request.excludedCredentials = excluded.map {
        ASAuthorizationSecurityKeyPublicKeyCredentialDescriptor(credentialID: $0, transports: [])
      }
      requests.append(request)
    }
    return requests
  }

  @MainActor private static func assertions(_ options: [String: Any]) -> [ASAuthorizationRequest] {
    let rpId = options["rpId"] as? String ?? ""
    let challenge = bytes(options["challenge"])
    let allowed = ids(options["allowCredentials"])
    let verification = ASAuthorizationPublicKeyCredentialUserVerificationPreference(
      rawValue: options["userVerification"] as? String ?? "preferred")
    let platform = ASAuthorizationPlatformPublicKeyCredentialProvider(relyingPartyIdentifier: rpId)
      .createCredentialAssertionRequest(challenge: challenge)
    platform.allowedCredentials = allowed.map { ASAuthorizationPlatformPublicKeyCredentialDescriptor(credentialID: $0) }
    platform.userVerificationPreference = verification
    let key = ASAuthorizationSecurityKeyPublicKeyCredentialProvider(relyingPartyIdentifier: rpId)
      .createCredentialAssertionRequest(challenge: challenge)
    key.allowedCredentials = allowed.map {
      ASAuthorizationSecurityKeyPublicKeyCredentialDescriptor(credentialID: $0, transports: ASAuthorizationSecurityKeyPublicKeyCredentialDescriptor.Transport.allSupported)
    }
    key.userVerificationPreference = verification
    return [platform, key]
  }

  private static func response(_ credential: ASAuthorizationCredential, options: [String: Any]) -> Result<String, Error> {
    var json: [String: Any] = ["clientExtensionResults": [String: Any]()]
    let wantsProps = (options["extensions"] as? [String: Any])?["credProps"] as? Bool == true
    switch credential {
    case let created as ASAuthorizationPlatformPublicKeyCredentialRegistration:
      json["id"] = text(created.credentialID)
      json["authenticatorAttachment"] = created.attachment == .crossPlatform ? "cross-platform" : "platform"
      json["response"] = [
        "clientDataJSON": text(created.rawClientDataJSON),
        "attestationObject": text(created.rawAttestationObject ?? Data()),
        "transports": created.attachment == .crossPlatform ? ["hybrid", "internal"] : ["internal", "hybrid"],
      ]
      if wantsProps { json["clientExtensionResults"] = ["credProps": ["rk": true]] }
    case let created as ASAuthorizationSecurityKeyPublicKeyCredentialRegistration:
      json["id"] = text(created.credentialID)
      json["authenticatorAttachment"] = "cross-platform"
      json["response"] = [
        "clientDataJSON": text(created.rawClientDataJSON),
        "attestationObject": text(created.rawAttestationObject ?? Data()),
        "transports": created.transports.map(\.rawValue),
      ]
    case let asserted as ASAuthorizationPlatformPublicKeyCredentialAssertion:
      json["id"] = text(asserted.credentialID)
      json["authenticatorAttachment"] = asserted.attachment == .crossPlatform ? "cross-platform" : "platform"
      json["response"] = [
        "clientDataJSON": text(asserted.rawClientDataJSON),
        "authenticatorData": text(asserted.rawAuthenticatorData),
        "signature": text(asserted.signature),
        "userHandle": asserted.userID.isEmpty ? NSNull() as Any : text(asserted.userID) as Any,
      ]
    case let asserted as ASAuthorizationSecurityKeyPublicKeyCredentialAssertion:
      json["id"] = text(asserted.credentialID)
      json["authenticatorAttachment"] = "cross-platform"
      json["response"] = [
        "clientDataJSON": text(asserted.rawClientDataJSON),
        "authenticatorData": text(asserted.rawAuthenticatorData),
        "signature": text(asserted.signature),
        "userHandle": asserted.userID.isEmpty ? NSNull() as Any : text(asserted.userID) as Any,
      ]
    default:
      return .failure(DOMError.named("NotAllowedError", ""))
    }
    guard let data = try? JSONSerialization.data(withJSONObject: json) else {
      return .failure(DOMError.named("NotAllowedError", ""))
    }
    return .success(String(decoding: data, as: UTF8.self))
  }
}

final class CredentialsDelegate: NSObject, ASAuthorizationControllerDelegate,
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
    settle(.failure(Self.domError(error)))
  }

  private func settle(_ result: Result<ASAuthorizationCredential, Error>) {
    let done = finish
    finish = nil
    done?(result)
  }

  private static func domError(_ error: Error) -> DOMError {
    let nsError = error as NSError
    if nsError.domain == ASAuthorizationError.errorDomain,
      nsError.code == ASAuthorizationError.Code.matchedExcludedCredential.rawValue
    {
      return .named("InvalidStateError", nsError.localizedDescription)
    }
    if nsError.domain == ASAuthorizationError.errorDomain, nsError.code == ASAuthorizationError.Code.failed.rawValue,
      nsError.localizedDescription.localizedCaseInsensitiveContains("associated")
    {
      return .named("SecurityError", nsError.localizedDescription)
    }
    return .named("NotAllowedError", nsError.localizedDescription)
  }
}
