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
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.util.Log
import androidx.activity.ComponentActivity
import androidx.activity.result.ActivityResultLauncher
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.graphics.drawable.IconCompat
import coil3.request.ImageRequest
import coil3.request.SuccessResult
import coil3.request.allowHardware
import coil3.size.Precision
import coil3.toBitmap
import dev.nativium.specs.NotificationButton
import dev.nativium.specs.NotificationRequest
import dev.nativium.specs.NotificationResponse
import dev.nativium.specs.NotificationsHostPermission
import dev.nativium.specs.NotificationsHostPermissionState
import dev.nativium.specs.ShownNotification
import dev.nativium.specs.SnNotificationsObservable
import dev.nativium.specs.SnNotificationsSpec
import java.io.File
import java.util.UUID
import kotlin.coroutines.resume
import kotlin.math.roundToInt
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

internal object NotificationResponses {
  const val ID = "dev.nativium.notification"
  const val ACTION = "dev.nativium.notification.action"
  const val CLOSED = "dev.nativium.notification.closed"
  const val RECORD = "dev.nativium.notification.record"
  private const val STORE = "nativium.notifications"
  private const val QUEUE = "queue"
  private val main = Handler(Looper.getMainLooper())
  private val listeners = Listeners<NotificationResponse>()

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
    val current = listeners.current
    if (current != null) return current(response)
    val queue = load(context)
    queue.put(JSONObject().put("id", response.id).put("action", response.action).put("isClosed", response.isClosed))
    context.getSharedPreferences(STORE, 0).edit().putString(QUEUE, queue.toString()).apply()
  }

  private fun load(context: Context): JSONArray =
    runCatching { JSONArray(context.getSharedPreferences(STORE, 0).getString(QUEUE, "[]")) }.getOrDefault(JSONArray())

  fun listen(owner: Any, context: Context, next: ((NotificationResponse) -> Unit)?) {
    listeners.listen(owner, next)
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

internal class NotificationPictures(
  val icon: Bitmap?,
  val image: Bitmap?,
  val badge: Bitmap?,
  val actions: List<Bitmap?>,
)

internal object NotificationResources {
  private const val TIMEOUT = 90_000L
  private const val FOLDER = "nativium-notifications"
  private val none = NotificationPictures(null, null, null, emptyList())

  suspend fun load(context: Context, request: NotificationRequest, local: (String) -> String): NotificationPictures =
    coroutineScope {
      fun fetch(url: String, width: Int, height: Int) = async { picture(context, local, url, width, height) }
      val icon = fetch(request.icon, 320, 320)
      val image = fetch(request.image, 1800, 900)
      val badge = fetch(request.badge, 96, 96)
      val actions = request.buttons.map { fetch(it.icon, 128, 128) }
      NotificationPictures(icon.await(), image.await(), badge.await(), actions.awaitAll())
    }

  private suspend fun picture(context: Context, local: (String) -> String, url: String, width: Int, height: Int): Bitmap? {
    if (url.isEmpty()) return null
    val request =
      ImageRequest.Builder(context).data(local(url)).size(width, height).precision(Precision.INEXACT).allowHardware(false).build()
    val result = withTimeoutOrNull(TIMEOUT) { Clients.images(context).execute(request) } as? SuccessResult ?: return null
    val bitmap = result.image.toBitmap()
    val scale = minOf(1f, width.toFloat() / bitmap.width, height.toFloat() / bitmap.height)
    if (scale >= 1f) return bitmap
    return Bitmap.createScaledBitmap(bitmap, maxOf(1, (bitmap.width * scale).roundToInt()), maxOf(1, (bitmap.height * scale).roundToInt()), true)
  }

  private fun folder(context: Context, key: String): File =
    File(context.noBackupFilesDir, "$FOLDER/${UUID.nameUUIDFromBytes(key.toByteArray())}")

  fun save(context: Context, key: String, pictures: NotificationPictures) {
    val folder = folder(context, key)
    folder.deleteRecursively()
    folder.mkdirs()
    val named = listOf("icon" to pictures.icon, "image" to pictures.image, "badge" to pictures.badge) +
      pictures.actions.mapIndexed { index, bitmap -> "action$index" to bitmap }
    for ((name, bitmap) in named) bitmap?.let { File(folder, "$name.png").outputStream().use { out -> it.compress(Bitmap.CompressFormat.PNG, 100, out) } }
  }

  fun restore(context: Context, key: String, actions: Int): NotificationPictures {
    val folder = folder(context, key)
    if (!folder.exists()) return none
    fun read(name: String): Bitmap? = File(folder, "$name.png").takeIf { it.exists() }?.let { BitmapFactory.decodeFile(it.path) }
    val pictures = NotificationPictures(read("icon"), read("image"), read("badge"), (0 until actions).map { read("action$it") })
    folder.deleteRecursively()
    return pictures
  }

  fun forget(context: Context, key: String) {
    folder(context, key).deleteRecursively()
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

  fun schedule(context: Context, request: NotificationRequest, pictures: NotificationPictures) {
    val buttons = JSONArray()
    for (button in request.buttons) buttons.put(JSONObject().put("action", button.action).put("title", button.title).put("icon", button.icon))
    val vibrate = JSONArray()
    for (duration in request.vibrate) vibrate.put(duration)
    val stored =
      JSONObject()
        .put("id", request.id)
        .put("title", request.title)
        .put("body", request.body)
        .put("isSilent", request.isSilent)
        .put("isRenotify", request.isRenotify)
        .put("icon", request.icon)
        .put("image", request.image)
        .put("badge", request.badge)
        .put("vibrate", vibrate)
        .put("buttons", buttons)
        .put("timestamp", request.timestamp)
        .put("showAt", request.showAt)
        .put("record", request.record)
    NotificationResources.save(context, request.key, pictures)
    context.getSharedPreferences(STORE, 0).edit().putString(request.key, stored.toString()).apply()
    arm(context, request.key, request.showAt.toLong())
  }

  fun ids(context: Context): List<String> =
    context.getSharedPreferences(STORE, 0).all.values.mapNotNull { value ->
      (value as? String)?.let { runCatching { JSONObject(it).getString("id") }.getOrNull() }
    }

  fun cancel(context: Context, key: String) {
    if (context.getSharedPreferences(STORE, 0).contains(key)) NotificationResources.forget(context, key)
    context.getSharedPreferences(STORE, 0).edit().remove(key).apply()
    val intent = pending(context, key, PendingIntent.FLAG_NO_CREATE) ?: return
    context.getSystemService(AlarmManager::class.java).cancel(intent)
  }

  fun fire(context: Context, intent: Intent) {
    show(context, intent.getStringExtra(KEY) ?: return)
  }

  private fun requestOf(key: String, stored: JSONObject): NotificationRequest {
    val buttons = stored.optJSONArray("buttons") ?: JSONArray()
    val vibrate = stored.optJSONArray("vibrate") ?: JSONArray()
    return NotificationRequest(
      id = stored.getString("id"),
      key = key,
      title = stored.getString("title"),
      body = stored.getString("body"),
      isSilent = stored.getBoolean("isSilent"),
      isRenotify = stored.getBoolean("isRenotify"),
      icon = stored.optString("icon"),
      image = stored.optString("image"),
      badge = stored.optString("badge"),
      vibrate = List(vibrate.length()) { vibrate.getDouble(it) },
      buttons =
        List(buttons.length()) {
          val button = buttons.getJSONObject(it)
          NotificationButton(button.getString("action"), button.getString("title"), button.optString("icon"))
        },
      timestamp = stored.getDouble("timestamp"),
      showAt = stored.getDouble("showAt"),
      record = stored.optString("record"),
    )
  }

  private fun show(context: Context, key: String) {
    val preferences = context.getSharedPreferences(STORE, 0)
    val stored = preferences.getString(key, null) ?: return
    val request =
      try {
        requestOf(key, JSONObject(stored))
      } catch (error: JSONException) {
        Log.e("Nativium", "a scheduled notification couldn't be read", error)
        return
      }
    preferences.edit().remove(key).apply()
    val pictures = NotificationResources.restore(context, key, request.buttons.size)
    try {
      NotificationPoster.post(context, request, pictures)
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
        .setAction(NotificationResponses.ID)
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        .putExtra(NotificationResponses.ID, request.id)
        .putExtra(NotificationResponses.ACTION, action)
    return PendingIntent.getActivity(context, code, intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
  }

  fun defaults(vibrationLength: Int, isSilent: Boolean): Int {
    if (isSilent) return 0
    var defaults = android.app.Notification.DEFAULT_ALL
    if (vibrationLength > 0) defaults = defaults and android.app.Notification.DEFAULT_VIBRATE.inv()
    return defaults
  }

  fun vibration(pattern: List<Double>): LongArray = LongArray(pattern.size + 1) { if (it == 0) 0L else pattern[it - 1].toLong() }

  fun isGranted(context: Context): Boolean =
    NotificationManagerCompat.from(context).areNotificationsEnabled() &&
      (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU ||
        context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED)

  suspend fun show(context: Context, request: NotificationRequest, local: (String) -> String) {
    if (!isGranted(context)) throw DOMException.notAllowed("No notification permission has been granted for this origin.")
    val pictures = NotificationResources.load(context.applicationContext, request, local)
    if (request.showAt > System.currentTimeMillis()) return NotificationTriggers.schedule(context, request, pictures)
    NotificationTriggers.cancel(context, request.key)
    withContext(Dispatchers.Main) {
      try {
        post(context, request, pictures)
      } catch (_: SecurityException) {
        throw DOMException.notAllowed("No notification permission has been granted for this origin.")
      }
    }
  }

  fun displayed(context: Context): List<ShownNotification> =
    context.getSystemService(NotificationManager::class.java).activeNotifications.mapNotNull {
      val extras = it.notification.extras
      extras.getString(NotificationResponses.ID)?.let { id -> ShownNotification(id, extras.getString(NotificationResponses.RECORD) ?: "") }
    }

  fun close(context: Context, keys: List<String>) {
    for (key in keys) {
      NotificationManagerCompat.from(context).cancel(key, 0)
      NotificationTriggers.cancel(context, key)
    }
  }

  fun requestOf(json: JSONObject): NotificationRequest {
    val vibrate = json.optJSONArray("vibrate") ?: JSONArray()
    val buttons = json.optJSONArray("buttons") ?: JSONArray()
    return NotificationRequest(
      id = json.optString("id"),
      key = json.optString("key"),
      title = json.optString("title"),
      body = json.optString("body"),
      isSilent = json.optBoolean("isSilent"),
      isRenotify = json.optBoolean("isRenotify"),
      icon = json.optString("icon"),
      image = json.optString("image"),
      badge = json.optString("badge"),
      vibrate = List(vibrate.length()) { vibrate.optDouble(it) },
      buttons =
        List(buttons.length()) {
          val button = buttons.getJSONObject(it)
          NotificationButton(button.optString("action"), button.optString("title"), button.optString("icon"))
        },
      timestamp = json.optDouble("timestamp"),
      showAt = json.optDouble("showAt"),
      record = json.optString("record"),
    )
  }

  fun post(context: Context, request: NotificationRequest, pictures: NotificationPictures) {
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
        .setStyle(
          pictures.image?.let { NotificationCompat.BigPictureStyle().bigPicture(it).setSummaryText(request.body) }
            ?: NotificationCompat.BigTextStyle().bigText(request.body),
        )
        .setLargeIcon(pictures.icon)
        .setWhen(request.timestamp.toLong())
        .setShowWhen(true)
        .setDefaults(defaults(request.vibrate.size, request.isSilent))
        .setVibrate(vibration(request.vibrate))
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
    pictures.badge?.let { builder.setSmallIcon(IconCompat.createWithBitmap(it)) }
    for ((index, button) in request.buttons.withIndex()) {
      val icon = pictures.actions.getOrNull(index)?.takeIf { pictures.image == null }?.let(IconCompat::createWithBitmap)
      builder.addAction(NotificationCompat.Action.Builder(icon, button.title, opening(context, request, button.action, code + index + 1)).build())
    }
    NotificationManagerCompat.from(context).notify(request.key, 0, builder.build())
  }
}

internal class NotificationsHost : SnNotificationsSpec() {
  private fun isGranted(): Boolean = NotificationPoster.isGranted(context)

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
    val view = nativeView
    NotificationPoster.show(context, request) { url -> view?.let { it.appFiles.uri(it.images.resolve(url)) } ?: url }
  }

  override suspend fun displayed(): List<ShownNotification> = NotificationPoster.displayed(context)

  override suspend fun scheduled(): List<String> = NotificationTriggers.ids(context)

  override fun close(keys: List<String>) = NotificationPoster.close(context, keys)

  override fun observe(member: SnNotificationsObservable, active: Boolean) {
    when (member) {
      SnNotificationsObservable.Responded -> {
        if (active) NotificationTriggers.rescheduleAll(context.applicationContext)
        NotificationResponses.listen(this, context.applicationContext, if (active) ::emitResponded else null)
      }
    }
  }

  override fun detach() {
    NotificationResponses.listen(this, context.applicationContext, null)
  }

  private companion object {
    const val PERMISSION = "notifications"
  }
}
