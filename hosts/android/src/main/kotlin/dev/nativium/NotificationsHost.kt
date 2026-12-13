package dev.nativium

import android.Manifest
import android.app.AlarmManager
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import androidx.activity.ComponentActivity
import androidx.activity.result.ActivityResultLauncher
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import dev.nativium.specs.NotificationButton
import dev.nativium.specs.NotificationRequest
import dev.nativium.specs.NotificationResponse
import dev.nativium.specs.NotificationsHostPermission
import dev.nativium.specs.NotificationsHostPermissionState
import dev.nativium.specs.ShownNotification
import dev.nativium.specs.SnNotificationsObservable
import dev.nativium.specs.SnNotificationsSpec
import java.util.UUID
import kotlin.coroutines.resume
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject

internal object NotificationResponses {
  const val ID = "dev.nativium.notification"
  const val ACTION = "dev.nativium.notification.action"
  const val CLOSED = "dev.nativium.notification.closed"
  const val RECORD = "dev.nativium.notification.record"
  private const val STORE = "nativium.notifications"
  private const val QUEUE = "queue"
  private val main = Handler(Looper.getMainLooper())
  private var listener: ((NotificationResponse) -> Unit)? = null

  fun take(context: Context, intent: Intent?) {
    val id = intent?.getStringExtra(ID) ?: return
    val response =
      NotificationResponse(
        id = id,
        action = intent.getStringExtra(ACTION) ?: "",
        isClosed = intent.getBooleanExtra(CLOSED, false),
        record = "",
      )
    intent.removeExtra(ID)
    main.post { deliver(context.applicationContext, response) }
  }

  private fun deliver(context: Context, response: NotificationResponse) {
    val current = listener
    if (current != null) return current(response)
    val queue = load(context)
    queue.put(JSONObject().put("id", response.id).put("action", response.action).put("isClosed", response.isClosed))
    context.getSharedPreferences(STORE, 0).edit().putString(QUEUE, queue.toString()).apply()
  }

  private fun load(context: Context): JSONArray =
    runCatching { JSONArray(context.getSharedPreferences(STORE, 0).getString(QUEUE, "[]")) }.getOrDefault(JSONArray())

  fun listen(context: Context, next: ((NotificationResponse) -> Unit)?) {
    listener = next
    if (next == null) return
    val queue = load(context)
    context.getSharedPreferences(STORE, 0).edit().remove(QUEUE).apply()
    main.post {
      for (index in 0 until queue.length()) {
        val item = queue.getJSONObject(index)
        next(NotificationResponse(item.getString("id"), item.getString("action"), item.getBoolean("isClosed"), ""))
      }
    }
  }
}

public class NotificationDismissReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    NotificationResponses.take(context, intent)
  }
}

internal object NotificationTriggers {
  private const val STORE = "nativium.notifications.triggers"
  private const val KEY = "dev.nativium.notification.trigger"

  private fun pending(context: Context, key: String, flags: Int): PendingIntent? {
    val intent = Intent(context, NotificationTriggerReceiver::class.java).setAction(KEY).putExtra(KEY, key)
    return PendingIntent.getBroadcast(context, key.hashCode(), intent, flags or PendingIntent.FLAG_IMMUTABLE)
  }

  private fun arm(context: Context, key: String, showAt: Long) {
    val intent = pending(context, key, PendingIntent.FLAG_UPDATE_CURRENT) ?: return
    context.getSystemService(AlarmManager::class.java).setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, showAt, intent)
  }

  fun rescheduleAll(context: Context) {
    val now = System.currentTimeMillis()
    for ((key, value) in context.getSharedPreferences(STORE, 0).all) {
      val showAt = (value as? String)?.let { runCatching { JSONObject(it).getDouble("showAt").toLong() }.getOrNull() } ?: continue
      if (showAt <= now) show(context, key) else arm(context, key, showAt)
    }
  }

  fun schedule(context: Context, request: NotificationRequest) {
    val buttons = JSONArray()
    for (button in request.buttons) buttons.put(JSONObject().put("action", button.action).put("title", button.title))
    val stored =
      JSONObject()
        .put("id", request.id)
        .put("title", request.title)
        .put("body", request.body)
        .put("isSilent", request.isSilent)
        .put("isRenotify", request.isRenotify)
        .put("requiresInteraction", request.requiresInteraction)
        .put("buttons", buttons)
        .put("timestamp", request.timestamp)
        .put("showAt", request.showAt)
        .put("record", request.record)
    context.getSharedPreferences(STORE, 0).edit().putString(request.key, stored.toString()).apply()
    arm(context, request.key, request.showAt.toLong())
  }

  fun ids(context: Context): List<String> =
    context.getSharedPreferences(STORE, 0).all.values.mapNotNull { value ->
      (value as? String)?.let { runCatching { JSONObject(it).getString("id") }.getOrNull() }
    }

  fun cancel(context: Context, key: String) {
    context.getSharedPreferences(STORE, 0).edit().remove(key).apply()
    val intent = pending(context, key, PendingIntent.FLAG_NO_CREATE) ?: return
    context.getSystemService(AlarmManager::class.java).cancel(intent)
  }

  fun fire(context: Context, intent: Intent) {
    show(context, intent.getStringExtra(KEY) ?: return)
  }

  private fun show(context: Context, key: String) {
    val preferences = context.getSharedPreferences(STORE, 0)
    val stored = preferences.getString(key, null)?.let { runCatching { JSONObject(it) }.getOrNull() } ?: return
    preferences.edit().remove(key).apply()
    val list = stored.optJSONArray("buttons") ?: JSONArray()
    val buttons = (0 until list.length()).map { NotificationButton(list.getJSONObject(it).getString("action"), list.getJSONObject(it).getString("title")) }
    val request =
      NotificationRequest(
        id = stored.getString("id"),
        key = key,
        title = stored.getString("title"),
        body = stored.getString("body"),
        isSilent = stored.getBoolean("isSilent"),
        isRenotify = stored.getBoolean("isRenotify"),
        requiresInteraction = stored.getBoolean("requiresInteraction"),
        buttons = buttons,
        timestamp = stored.getDouble("timestamp"),
        showAt = stored.getDouble("showAt"),
        record = stored.optString("record"),
      )
    try {
      NotificationPoster.post(context, request)
    } catch (_: SecurityException) {
    }
  }
}

public class NotificationTriggerReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    NotificationTriggers.fire(context, intent)
  }
}

public class NotificationRescheduleReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    NotificationTriggers.rescheduleAll(context)
  }
}

internal object NotificationPoster {
  private const val CHANNEL = "nativium.notifications"
  private const val SILENT_CHANNEL = "nativium.notifications.silent"

  private fun channel(context: Context, isSilent: Boolean): String {
    val id = if (isSilent) SILENT_CHANNEL else CHANNEL
    val system = context.getSystemService(NotificationManager::class.java)
    if (system.getNotificationChannel(id) == null) {
      val importance = if (isSilent) NotificationManager.IMPORTANCE_LOW else NotificationManager.IMPORTANCE_DEFAULT
      system.createNotificationChannel(
        NotificationChannel(id, context.getString(if (isSilent) R.string.nativium_silent_notifications else R.string.nativium_notifications), importance),
      )
    }
    return id
  }

  private fun opening(context: Context, request: NotificationRequest, action: String, code: Int): PendingIntent {
    val intent =
      (context.packageManager.getLaunchIntentForPackage(context.packageName) ?: Intent())
        .setPackage(context.packageName)
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        .putExtra(NotificationResponses.ID, request.id)
        .putExtra(NotificationResponses.ACTION, action)
    return PendingIntent.getActivity(context, code, intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
  }

  fun post(context: Context, request: NotificationRequest) {
    val code = request.id.hashCode()
    val dismissed =
      Intent(context, NotificationDismissReceiver::class.java)
        .putExtra(NotificationResponses.ID, request.id)
        .putExtra(NotificationResponses.CLOSED, true)
    val builder =
      NotificationCompat.Builder(context, channel(context, request.isSilent))
        .setSmallIcon(context.applicationInfo.icon)
        .setContentTitle(request.title)
        .setContentText(request.body)
        .setStyle(NotificationCompat.BigTextStyle().bigText(request.body))
        .setWhen(request.timestamp.toLong())
        .setShowWhen(true)
        .setSilent(request.isSilent)
        .setOnlyAlertOnce(!request.isRenotify)
        .setContentIntent(opening(context, request, "", code))
        .setDeleteIntent(
          PendingIntent.getBroadcast(context, code, dismissed, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE),
        )
        .addExtras(
          android.os.Bundle().apply {
            putString(NotificationResponses.ID, request.id)
            putString(NotificationResponses.RECORD, request.record)
          },
        )
    for ((index, button) in request.buttons.withIndex())
      builder.addAction(0, button.title, opening(context, request, button.action, code + index + 1))
    NotificationManagerCompat.from(context).notify(request.key, 0, builder.build())
  }
}

internal class NotificationsHost : SnNotificationsSpec() {
  private val manager: NotificationManagerCompat
    get() = NotificationManagerCompat.from(context)

  private fun isGranted(): Boolean =
    manager.areNotificationsEnabled() &&
      (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU ||
        context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED)

  private fun state(): NotificationsHostPermissionState {
    if (isGranted()) return NotificationsHostPermissionState.Granted
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return NotificationsHostPermissionState.Denied
    val asked = context.getSharedPreferences("nativium.permissions", 0).getBoolean(PERMISSION, false)
    val host = activity as? ComponentActivity
    val rationale = host?.shouldShowRequestPermissionRationale(Manifest.permission.POST_NOTIFICATIONS) == true
    return if (!asked || rationale) NotificationsHostPermissionState.Prompt else NotificationsHostPermissionState.Denied
  }

  override fun permission(): String =
    when (state()) {
      NotificationsHostPermissionState.Granted -> "granted"
      NotificationsHostPermissionState.Denied -> "denied"
      NotificationsHostPermissionState.Prompt -> "default"
    }

  override suspend fun permissionState(name: NotificationsHostPermission): NotificationsHostPermissionState = state()

  override suspend fun requestPermission(name: NotificationsHostPermission): NotificationsHostPermissionState {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return state()
    val host = activity as? ComponentActivity ?: return state()
    withContext(Dispatchers.Main) {
      suspendCancellableCoroutine { done ->
        val key = "nativium.permission.${UUID.randomUUID()}"
        var launcher: ActivityResultLauncher<String>? = null
        launcher =
          host.activityResultRegistry.register(key, ActivityResultContracts.RequestPermission()) {
            launcher?.unregister()
            done.resume(Unit)
          }
        launcher.launch(Manifest.permission.POST_NOTIFICATIONS)
      }
    }
    context.getSharedPreferences("nativium.permissions", 0).edit().putBoolean(PERMISSION, true).apply()
    return state()
  }

  override suspend fun show(request: NotificationRequest) {
    if (!isGranted()) throw DOMException.notAllowed("No notification permission has been granted for this origin.")
    if (request.showAt > System.currentTimeMillis()) return NotificationTriggers.schedule(context, request)
    NotificationTriggers.cancel(context, request.key)
    withContext(Dispatchers.Main) {
      try {
        NotificationPoster.post(context, request)
      } catch (_: SecurityException) {
        throw DOMException.notAllowed("No notification permission has been granted for this origin.")
      }
    }
  }

  override suspend fun displayed(): List<ShownNotification> =
    context.getSystemService(NotificationManager::class.java).activeNotifications.mapNotNull {
      val extras = it.notification.extras
      extras.getString(NotificationResponses.ID)?.let { id -> ShownNotification(id, extras.getString(NotificationResponses.RECORD) ?: "") }
    }

  override suspend fun scheduled(): List<String> = NotificationTriggers.ids(context)

  override fun close(keys: List<String>) {
    for (key in keys) {
      manager.cancel(key, 0)
      NotificationTriggers.cancel(context, key)
    }
  }

  override fun observe(member: SnNotificationsObservable, active: Boolean) {
    when (member) {
      SnNotificationsObservable.Responded -> {
        if (active) NotificationTriggers.rescheduleAll(context.applicationContext)
        NotificationResponses.listen(context.applicationContext, if (active) ::emitResponded else null)
      }
    }
  }

  override fun detach() {
    NotificationResponses.listen(context.applicationContext, null)
  }

  private companion object {
    const val PERMISSION = "notifications"
  }
}
