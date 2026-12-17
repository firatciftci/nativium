import Foundation
import LocalAuthentication
import Security

final class SecureStorageHost: SnSecureStorageSpec {
  @MainActor private var service: String {
    "\(nativeView?.storageOrigin ?? Bundle.main.bundleIdentifier ?? "app") secure storage"
  }

  func canAuthenticate() throws -> Bool {
    LAContext().canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: nil)
  }

  @concurrent func get(key: String, prompt: String) async throws -> String? {
    let base = Self.query(await service, key)
    var lookup = base
    lookup[kSecReturnAttributes as String] = true
    lookup[kSecMatchLimit as String] = kSecMatchLimitOne
    var found: CFTypeRef?
    let status = SecItemCopyMatching(lookup as CFDictionary, &found)
    if status == errSecItemNotFound { return nil }
    guard status == errSecSuccess, let attributes = found as? Dictionary<String, Any> else { throw Self.failure(status) }
    var query = base
    query[kSecReturnData as String] = true
    query[kSecMatchLimit as String] = kSecMatchLimitOne
    if let enrolled = attributes[kSecAttrGeneric as String] as? Data {
      let context = LAContext()
      guard context.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: nil),
        context.domainState.biometry.stateHash == enrolled
      else {
        SecItemDelete(base as CFDictionary)
        return nil
      }
      do {
        _ = try await context.evaluatePolicy(
          .deviceOwnerAuthenticationWithBiometrics, localizedReason: prompt.isEmpty ? Self.appName : prompt)
      } catch {
        throw DOMError.named("NotAllowedError", "Authentication didn't succeed")
      }
      query[kSecUseAuthenticationContext as String] = context
    }
    var result: CFTypeRef?
    let read = SecItemCopyMatching(query as CFDictionary, &result)
    if read == errSecItemNotFound { return nil }
    guard read == errSecSuccess, let data = result as? Data else { throw Self.failure(read) }
    return String(decoding: data, as: UTF8.self)
  }

  @concurrent func set(key: String, value: String, isProtected: Bool) async throws {
    let query = Self.query(await service, key)
    var item = query
    item[kSecValueData as String] = Data(value.utf8)
    if isProtected {
      let context = LAContext()
      guard context.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: nil),
        let enrolled = context.domainState.biometry.stateHash
      else { throw DOMError.named("NotSupportedError", "This device has no biometrics enrolled") }
      guard
        let access = SecAccessControlCreateWithFlags(
          nil, kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly, .biometryCurrentSet, nil)
      else { throw DOMError.named("OperationError", "The keychain couldn't protect the value") }
      item[kSecAttrAccessControl as String] = access
      item[kSecAttrGeneric as String] = enrolled
    } else {
      item[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlock
    }
    SecItemDelete(query as CFDictionary)
    let status = SecItemAdd(item as CFDictionary, nil)
    guard status == errSecSuccess else { throw Self.failure(status) }
  }

  @concurrent func delete(key: String) async throws {
    let status = SecItemDelete(Self.query(await service, key) as CFDictionary)
    guard status == errSecSuccess || status == errSecItemNotFound else { throw Self.failure(status) }
  }

  private nonisolated static var appName: String {
    Bundle.main.object(forInfoDictionaryKey: "CFBundleDisplayName") as? String
      ?? Bundle.main.object(forInfoDictionaryKey: "CFBundleName") as? String ?? "app"
  }

  private nonisolated static func query(_ service: String, _ key: String) -> Dictionary<String, Any> {
    [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: service,
      kSecAttrAccount as String: key,
    ]
  }

  private nonisolated static func failure(_ status: OSStatus) -> DOMError {
    switch status {
    case errSecUserCanceled, errSecAuthFailed:
      return DOMError.named("NotAllowedError", "Authentication didn't succeed")
    case errSecInteractionNotAllowed:
      return DOMError.named("NotAllowedError", "The device is locked")
    case errSecMissingEntitlement:
      return DOMError.named("NotSupportedError", "The app can't use the keychain")
    default:
      let message = SecCopyErrorMessageString(status, nil) as String? ?? "keychain error \(status)"
      return DOMError.named("OperationError", message)
    }
  }
}
