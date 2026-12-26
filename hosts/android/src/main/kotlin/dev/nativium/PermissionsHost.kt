package dev.nativium

import android.content.Intent
import android.net.Uri
import android.provider.Settings
import dev.nativium.specs.PermissionsHostPermission
import dev.nativium.specs.PermissionsHostPermissionState
import dev.nativium.specs.SnPermissionsSpec
import kotlin.coroutines.resume
import kotlinx.coroutines.suspendCancellableCoroutine

internal class PermissionsHost : SnPermissionsSpec() {
  override suspend fun permissionState(name: PermissionsHostPermission): PermissionsHostPermissionState =
    when {
      LocalNetwork.isGranted(context) -> PermissionsHostPermissionState.Granted
      LocalNetwork.isDenied(context) -> PermissionsHostPermissionState.Denied
      else -> PermissionsHostPermissionState.Prompt
    }

  override suspend fun requestPermission(name: PermissionsHostPermission): PermissionsHostPermissionState {
    suspendCancellableCoroutine { done -> LocalNetwork.ask(context).thenRun { done.resume(Unit) } }
    return permissionState(name)
  }

  override suspend fun openSettings() {
    val intent =
      Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", context.packageName, null))
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    context.startActivity(intent)
  }
}
