import UIKit

final class PermissionsHost: SnPermissionsSpec {
  func permissionState(name: PermissionsHostPermission) async -> PermissionsHostPermissionState { .prompt }

  func requestPermission(name: PermissionsHostPermission) async -> PermissionsHostPermissionState { .prompt }

  @MainActor func openSettings() async throws {
    guard let url = URL(string: UIApplication.openSettingsURLString), await UIApplication.shared.open(url) else {
      throw DOMError.notSupported("the system didn't open the app's settings")
    }
  }
}
