package dev.nativium.example

import android.Manifest
import android.content.pm.PackageManager
import android.provider.ContactsContract
import androidx.activity.ComponentActivity
import androidx.activity.result.ActivityResultLauncher
import androidx.activity.result.contract.ActivityResultContracts
import dev.nativium.specs.ContactsPermission
import dev.nativium.specs.ContactsPermissionState
import dev.nativium.specs.ContactsSpec
import java.util.UUID
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import kotlin.coroutines.resume

class ContactsModule : ContactsSpec() {
  override suspend fun count(): Double =
    context.contentResolver.query(ContactsContract.Contacts.CONTENT_URI, null, null, null, null).use {
      (it?.count ?: 0).toDouble()
    }

  override suspend fun permissionState(name: ContactsPermission): ContactsPermissionState {
    if (context.checkSelfPermission(Manifest.permission.READ_CONTACTS) == PackageManager.PERMISSION_GRANTED)
      return ContactsPermissionState.Granted
    val asked = context.getSharedPreferences("nativium.permissions", 0).getBoolean(name.value, false)
    val rationale = (activity as? ComponentActivity)?.shouldShowRequestPermissionRationale(Manifest.permission.READ_CONTACTS) == true
    return if (!asked || rationale) ContactsPermissionState.Prompt else ContactsPermissionState.Denied
  }

  override suspend fun requestPermission(name: ContactsPermission): ContactsPermissionState {
    val host = activity as? ComponentActivity ?: return permissionState(name)
    withContext(Dispatchers.Main) {
      suspendCancellableCoroutine { done ->
        val key = "nativium.permission.${UUID.randomUUID()}"
        var launcher: ActivityResultLauncher<String>? = null
        launcher =
          host.activityResultRegistry.register(key, ActivityResultContracts.RequestPermission()) {
            launcher?.unregister()
            done.resume(Unit)
          }
        launcher.launch(Manifest.permission.READ_CONTACTS)
      }
    }
    context.getSharedPreferences("nativium.permissions", 0).edit().putBoolean(name.value, true).apply()
    return permissionState(name)
  }
}
