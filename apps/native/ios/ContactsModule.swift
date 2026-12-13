import Contacts
import Nativium

final class ContactsModule: ContactsSpec {
  func count() async throws -> Double {
    let request = CNContactFetchRequest(keysToFetch: [])
    var total = 0.0
    try CNContactStore().enumerateContacts(with: request) { _, _ in total += 1 }
    return total
  }

  func permissionState(name: ContactsPermission) async -> ContactsPermissionState {
    switch CNContactStore.authorizationStatus(for: .contacts) {
    case .authorized, .limited: .granted
    case .notDetermined: .prompt
    default: .denied
    }
  }

  func requestPermission(name: ContactsPermission) async -> ContactsPermissionState {
    _ = try? await CNContactStore().requestAccess(for: .contacts)
    return await permissionState(name: name)
  }
}
