// Generated from contacts.native.ts by Nativium. Edits are overwritten.

import Foundation
import Nativium

enum ContactsPermission: String, NativeEnum {
  case contacts = "contacts"
}

enum ContactsPermissionState: String, NativeEnum {
  case granted = "granted"
  case denied = "denied"
  case prompt = "prompt"
}

/// The user's contacts.
@MainActor
protocol ContactsSpec: NativeModule {
  /// How many contacts the address book holds.
  @concurrent func count() async throws -> Double
  /// The current state of one of the spec's permissions.
  @concurrent func permissionState(name: ContactsPermission) async throws -> ContactsPermissionState
  /// Asks the user for one of the spec's permissions and returns the new state.
  @concurrent func requestPermission(name: ContactsPermission) async throws -> ContactsPermissionState
}

extension ContactsSpec {
  static var nativeName: String { "Contacts" }

  static var nativeHash: String { "d11855b9794c3413" }

  func nativeSlots() -> [NativeSlot] {
    [
    .async { a in
      return {
        return .number(try await self.count())
      }
    },
    .async { a in
      let p0 = try a.enumeration(1, ContactsPermission.self)
      return {
        return .number(Double(try await self.permissionState(name: p0).nativeIndex))
      }
    },
    .async { a in
      let p0 = try a.enumeration(1, ContactsPermission.self)
      return {
        return .number(Double(try await self.requestPermission(name: p0).nativeIndex))
      }
    },
    ]
  }
}
