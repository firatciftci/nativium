package dev.nativium

import android.app.PendingIntent
import android.content.ActivityNotFoundException
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.Build
import android.os.Handler
import android.os.Looper
import androidx.activity.ComponentActivity
import androidx.activity.result.ActivityResultLauncher
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.ContextCompat

internal class ShareSheet(private val context: Context, private val finished: (Int, Boolean) -> Unit) {
  private class Active(val id: Int, val receiver: BroadcastReceiver, val launcher: ActivityResultLauncher<Intent>)

  private val handler = Handler(Looper.getMainLooper())
  private var active: Active? = null

  fun share(id: Int, intent: Intent, title: String?) {
    val activity = context as? ComponentActivity
    if (activity == null) {
      val chooser = Intent.createChooser(intent, title).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      val isStarted = runCatching { context.startActivity(chooser) }.isSuccess
      handler.post { finished(id, isStarted) }
      return
    }
    active?.let { finish(it.id, false) }
    val action = "${activity.packageName}.nativium.SHARE_TARGET_CHOSEN"
    val receiver =
      object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) = finish(id, true)
      }
    ContextCompat.registerReceiver(activity, receiver, IntentFilter(action), ContextCompat.RECEIVER_NOT_EXPORTED)
    val mutable = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) PendingIntent.FLAG_MUTABLE else 0
    val flags = PendingIntent.FLAG_CANCEL_CURRENT or PendingIntent.FLAG_ONE_SHOT or mutable
    val chosen = PendingIntent.getBroadcast(activity, id, Intent(action).setPackage(activity.packageName), flags)
    val launcher =
      activity.activityResultRegistry.register("nativium.share.$id", ActivityResultContracts.StartActivityForResult()) {
        finish(id, false)
      }
    active = Active(id, receiver, launcher)
    try {
      launcher.launch(Intent.createChooser(intent, title, chosen.intentSender))
    } catch (_: ActivityNotFoundException) {
      finish(id, false)
    }
  }

  fun dismiss() {
    val activity = context as? ComponentActivity ?: return
    if (active == null) return
    activity.startActivity(
      Intent(activity, activity.javaClass).addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP),
    )
  }

  private fun finish(id: Int, done: Boolean) {
    val current = active?.takeIf { it.id == id } ?: return
    active = null
    val _ = runCatching { context.unregisterReceiver(current.receiver) }
    handler.post { current.launcher.unregister() }
    finished(id, done)
  }
}
