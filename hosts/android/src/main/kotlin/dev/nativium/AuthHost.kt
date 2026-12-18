package dev.nativium

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.activity.ComponentActivity
import androidx.activity.result.ActivityResultLauncher
import androidx.activity.result.contract.ActivityResultContract
import androidx.browser.auth.AuthTabIntent
import androidx.browser.customtabs.CustomTabsClient
import androidx.browser.customtabs.CustomTabsIntent
import dev.nativium.specs.SnAuthSpec
import java.util.UUID
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

public object AuthSessions {
  private class Pending(val callback: String, val isTab: Boolean) {
    val result = CompletableDeferred<String>()
    var wasPaused = false
  }

  private val pending = HashMap<Int, Pending>()

  internal fun begin(activity: Activity, callback: String, isTab: Boolean): CompletableDeferred<String> {
    finish(activity, "")
    return Pending(callback, isTab).also { pending[activity.taskId] = it }.result
  }

  internal fun finish(activity: Activity, value: String, result: CompletableDeferred<String>? = null) {
    val current = pending[activity.taskId] ?: return
    if (result != null && result !== current.result) return
    pending.remove(activity.taskId)
    current.result.complete(value)
  }

  public fun take(activity: Activity, intent: Intent?): Boolean {
    val current = pending[activity.taskId] ?: return false
    val uri = intent?.takeIf { it.action == Intent.ACTION_VIEW }?.data ?: return false
    if (!matches(uri, current.callback)) return false
    finish(activity, uri.toString())
    return true
  }

  internal fun isPending(activity: Activity): Boolean = activity.taskId in pending

  public fun paused(activity: Activity) {
    pending[activity.taskId]?.wasPaused = true
  }

  public fun resumed(activity: Activity) {
    val current = pending[activity.taskId] ?: return
    if (!current.isTab && current.wasPaused) finish(activity, "")
  }

  private fun matches(uri: Uri, callback: String): Boolean {
    if (callback.endsWith(":")) return uri.scheme.equals(callback.dropLast(1), ignoreCase = true)
    val expected = Uri.parse(callback)
    return uri.scheme == expected.scheme && uri.host == expected.host && uri.port == expected.port && uri.path == expected.path
  }
}

private object AuthTabResult : ActivityResultContract<Intent, Uri?>() {
  override fun createIntent(context: Context, input: Intent): Intent = input

  override fun parseResult(resultCode: Int, intent: Intent?): Uri? = if (resultCode == AuthTabIntent.RESULT_OK) intent?.data else null
}

internal class AuthHost : SnAuthSpec() {
  override suspend fun start(url: String, callback: String): String {
    val result =
      withContext(Dispatchers.Main) {
        val host = activity as? ComponentActivity ?: return@withContext null
        val target = Uri.parse(url)
        val provider = CustomTabsClient.getPackageName(host, null)
        val isTab = provider != null && CustomTabsClient.isAuthTabSupported(host, provider)
        val result = AuthSessions.begin(host, callback, isTab)
        if (!isTab) {
          runCatching { CustomTabsIntent.Builder().build().launchUrl(host, target) }.onFailure { AuthSessions.finish(host, "", result) }
          return@withContext result
        }
        lateinit var launcher: ActivityResultLauncher<Intent>
        launcher =
          host.activityResultRegistry.register("nativium.auth.${UUID.randomUUID()}", AuthTabResult) { uri ->
            launcher.unregister()
            AuthSessions.finish(host, uri?.toString() ?: "", result)
          }
        val intent = AuthTabIntent.Builder().build()
        if (callback.endsWith(":")) {
          intent.launch(launcher, target, callback.dropLast(1))
        } else {
          val expected = Uri.parse(callback)
          intent.launch(launcher, target, expected.host.orEmpty(), expected.path ?: "/")
        }
        result
      }
    return result?.await() ?: ""
  }

  override fun scheme(): String = "${context.packageName.lowercase()}.auth"

  override fun cancel() {
    val host = activity ?: return
    if (!AuthSessions.isPending(host)) return
    AuthSessions.finish(host, "")
    host.runOnUiThread {
      host.startActivity(Intent(host, host.javaClass).addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP))
    }
  }
}
