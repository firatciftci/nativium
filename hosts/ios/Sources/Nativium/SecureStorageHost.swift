import Foundation
import LocalAuthentication
import OSLog
import Security

private let log = Logger(subsystem: "dev.nativium", category: "secure storage")

final class SecureStorageHost: SnSecureStorageSpec {
  private enum Item {
    case plain(String)
    case protected(slot: Int)
  }

  private nonisolated static let lock = NSLock()

  @MainActor private var origin: String {
    nativePage?.origin ?? Bundle.main.bundleIdentifier ?? "app"
  }

  func canAuthenticate() throws -> Bool {
    LAContext().canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: nil)
  }

  @concurrent func get(key: String, prompt: String) async throws -> String? {
    let keychain = Keychain(origin: await origin, key: key)
    let found = try Self.lock.withLock {
      let item = try Self.current(keychain)
      if item == nil { Self.clean(keychain.slots) }
      return item
    }
    guard let found else { return nil }
    if case .plain(let value) = found { return value }
    let context = LAContext()
    do {
      _ = try await context.evaluatePolicy(
        .deviceOwnerAuthenticationWithBiometrics, localizedReason: prompt.isEmpty ? Self.appName : prompt)
    } catch LAError.biometryNotEnrolled, LAError.passcodeNotSet {
      return try Self.lock.withLock {
        guard let item = try Self.current(keychain) else { return nil }
        if case .plain(let value) = item { return value }
        Self.clean([keychain.item] + keychain.slots)
        return nil
      }
    } catch {
      throw DOMError.named("NotAllowedError", error.localizedDescription)
    }
    return try Self.lock.withLock {
      guard let item = try Self.current(keychain) else { return nil }
      switch item {
      case .plain(let value): return value
      case .protected(let slot):
        let slots = keychain.slots
        let found = try Self.copy(slots[slot], [kSecReturnData], context)
        Self.clean(found == nil ? [keychain.item] + slots : [slots[1 - slot]])
        return (found as? Data).map { String(decoding: $0, as: UTF8.self) }
      }
    }
  }

  @MainActor func set(key: String, value: String, isProtected: Bool) async throws {
    try await Self.set(Keychain(origin: origin, key: key), value, isProtected)
  }

  @concurrent private static func set(_ keychain: Keychain, _ value: String, _ isProtected: Bool) async throws {
    let data = Data(value.utf8)
    if !isProtected {
      return try Self.lock.withLock {
        _ = try Self.current(keychain)
        try Self.put(keychain.item, data: data, slot: nil)
        Self.clean(keychain.slots)
      }
    }
    guard LAContext().canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: nil) else {
      throw DOMError.named("NotSupportedError", "This device has no biometrics enrolled")
    }
    guard
      let access = SecAccessControlCreateWithFlags(
        nil, kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly, .biometryCurrentSet, nil)
    else { throw DOMError.named("OperationError", "The keychain couldn't protect the value") }
    try Self.lock.withLock {
      let slots = keychain.slots
      var old = 1
      if case .protected(let slot) = try Self.current(keychain) { old = slot }
      let new = slots[1 - old]
      try Self.delete(new)
      let attributes: Dictionary<String, Any> = [
        kSecAttrAccessControl as String: access, kSecValueData as String: data,
      ]
      try Self.check(SecItemAdd(new.merging(attributes) { $1 } as CFDictionary, nil))
      do {
        try Self.put(keychain.item, data: Data(), slot: 1 - old)
      } catch {
        Self.clean([new])
        throw error
      }
      Self.clean([slots[old]])
    }
  }

  @MainActor func delete(key: String) async throws {
    try await Self.delete(Keychain(origin: origin, key: key))
  }

  @concurrent private static func delete(_ keychain: Keychain) async throws {
    try Self.lock.withLock {
      try Self.delete(keychain.item)
      Self.clean(keychain.slots)
    }
  }

  private struct Keychain {
    var origin: String
    var key: String

    var item: Dictionary<String, Any> { query("secret") }

    var slots: Array<Dictionary<String, Any>> {
      let context = LAContext()
      context.interactionNotAllowed = true
      return ["protected secret 0", "protected secret 1"].map { service in
        query(service).merging([kSecUseAuthenticationContext as String: context]) { $1 }
      }
    }

    private func query(_ service: String) -> Dictionary<String, Any> {
      [
        kSecClass as String: kSecClassGenericPassword,
        kSecAttrService as String: "\(origin) \(service)",
        kSecAttrAccount as String: key,
      ]
    }
  }

  private nonisolated static var appName: String {
    Bundle.main.object(forInfoDictionaryKey: "CFBundleDisplayName") as? String
      ?? Bundle.main.object(forInfoDictionaryKey: "CFBundleName") as? String ?? "app"
  }

  private nonisolated static func current(_ keychain: Keychain) throws -> Item? {
    let found = try copy(keychain.item, [kSecReturnAttributes, kSecReturnData], nil)
    guard let attributes = found as? Dictionary<String, Any> else { return nil }
    switch attributes[kSecAttrGeneric as String] as? Data {
    case nil, Data(): return .plain(String(decoding: attributes[kSecValueData as String] as? Data ?? Data(), as: UTF8.self))
    case Data([0]): return .protected(slot: 0)
    case Data([1]): return .protected(slot: 1)
    default: throw DOMError.notSupported("The value was saved by a newer version of this app")
    }
  }

  private nonisolated static func put(_ query: Dictionary<String, Any>, data: Data, slot: Int?) throws {
    let attributes: Dictionary<String, Any> = [
      kSecValueData as String: data,
      kSecAttrGeneric as String: slot.map { Data([UInt8($0)]) } ?? Data(),
      kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
    ]
    let updated = SecItemUpdate(query as CFDictionary, attributes as CFDictionary)
    if updated != errSecItemNotFound { return try check(updated) }
    try check(SecItemAdd(query.merging(attributes) { $1 } as CFDictionary, nil))
  }

  private nonisolated static func copy(
    _ query: Dictionary<String, Any>, _ results: Array<CFString>, _ context: LAContext?
  ) throws -> CFTypeRef? {
    var query = query
    if let context { query[kSecUseAuthenticationContext as String] = context }
    query[kSecMatchLimit as String] = kSecMatchLimitOne
    for result in results { query[result as String] = true }
    var found: CFTypeRef?
    let status = SecItemCopyMatching(query as CFDictionary, &found)
    if status == errSecItemNotFound { return nil }
    try check(status)
    return found
  }

  private nonisolated static func clean(_ items: Array<Dictionary<String, Any>>) {
    for item in items {
      do {
        try delete(item)
      } catch {
        log.error("removing an old value failed: \(error.localizedDescription, privacy: .public)")
      }
    }
  }

  private nonisolated static func delete(_ query: Dictionary<String, Any>) throws {
    let status = SecItemDelete(query as CFDictionary)
    if status != errSecItemNotFound { try check(status) }
  }

  private nonisolated static func check(_ status: OSStatus) throws {
    if status != errSecSuccess { throw failure(status) }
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
