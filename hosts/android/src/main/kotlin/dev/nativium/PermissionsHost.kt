package dev.nativium

import android.content.Intent
import android.net.Uri
import android.provider.Settings
import dev.nativium.specs.SnPermissionsSpec

internal class PermissionsHost : SnPermissionsSpec() {
  override suspend fun openSettings() {
    val intent =
      Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", context.packageName, null))
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    context.startActivity(intent)
  }
}
