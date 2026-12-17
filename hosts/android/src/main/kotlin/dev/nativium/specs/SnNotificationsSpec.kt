// Generated from notifications.native.ts by Nativium. Edits are overwritten.
package dev.nativium.specs

import androidx.annotation.Keep
import dev.nativium.BlobRef
import dev.nativium.DOMException
import dev.nativium.JSFunction
import dev.nativium.JSONValue
import dev.nativium.NativeModule
import dev.nativium.NativeNode
import dev.nativium.NativeObject
import dev.nativium.NativeReader
import dev.nativium.NativeRecord
import dev.nativium.NativeResult
import dev.nativium.NativeSurface
import dev.nativium.NativeViewInstance
import dev.nativium.NativeWriter
import dev.nativium.nativeEnum
import kotlinx.coroutines.flow.Flow

internal enum class NotificationsHostPermission(val value: String) {
  Notifications("notifications"),
}

internal enum class NotificationsHostPermissionState(val value: String) {
  Granted("granted"),
  Denied("denied"),
  Prompt("prompt"),
}

internal data class NotificationButton(
  val action: String,
  val title: String,
  val icon: String,
) : NativeRecord {
  override fun write(w: NativeWriter) {
    w.string(this.action)
    w.string(this.title)
    w.string(this.icon)
  }

  companion object {
    fun read(r: NativeReader): NotificationButton = NotificationButton(action = r.string(), title = r.string(), icon = r.string())
  }
}

internal data class NotificationRequest(
  val id: String,
  val key: String,
  val title: String,
  val body: String,
  val isSilent: Boolean,
  val isRenotify: Boolean,
  val icon: String,
  val image: String,
  val badge: String,
  val vibrate: List<Double>,
  val buttons: List<NotificationButton>,
  val timestamp: Double,
  val showAt: Double,
  val record: String,
) : NativeRecord {
  override fun write(w: NativeWriter) {
    w.string(this.id)
    w.string(this.key)
    w.string(this.title)
    w.string(this.body)
    w.bool(this.isSilent)
    w.bool(this.isRenotify)
    w.string(this.icon)
    w.string(this.image)
    w.string(this.badge)
    w.array(this.vibrate) { x1 -> this.f64(x1) }
    w.array(this.buttons) { x1 -> x1.write(this) }
    w.f64(this.timestamp)
    w.f64(this.showAt)
    w.string(this.record)
  }

  companion object {
    fun read(r: NativeReader): NotificationRequest = NotificationRequest(id = r.string(), key = r.string(), title = r.string(), body = r.string(), isSilent = r.bool(), isRenotify = r.bool(), icon = r.string(), image = r.string(), badge = r.string(), vibrate = r.array { this.f64() }, buttons = r.array { NotificationButton.read(this) }, timestamp = r.f64(), showAt = r.f64(), record = r.string())
  }
}

internal data class ShownNotification(
  val id: String,
  val record: String,
) : NativeRecord {
  override fun write(w: NativeWriter) {
    w.string(this.id)
    w.string(this.record)
  }

  companion object {
    fun read(r: NativeReader): ShownNotification = ShownNotification(id = r.string(), record = r.string())
  }
}

internal data class NotificationResponse(
  val id: String,
  val action: String,
  val isClosed: Boolean,
  val record: String,
) : NativeRecord {
  override fun write(w: NativeWriter) {
    w.string(this.id)
    w.string(this.action)
    w.bool(this.isClosed)
    w.string(this.record)
  }

  companion object {
    fun read(r: NativeReader): NotificationResponse = NotificationResponse(id = r.string(), action = r.string(), isClosed = r.bool(), record = r.string())
  }
}

internal enum class SnNotificationsObservable {
  Responded,
}

internal abstract class SnNotificationsSpec : NativeModule("sn.notifications", "95646571e8551f1e") {
  abstract fun permission(): String

  abstract suspend fun show(request: NotificationRequest)

  abstract suspend fun displayed(): List<ShownNotification>

  abstract suspend fun scheduled(): List<String>

  abstract fun close(keys: List<String>)

  /** The current state of one of the spec's permissions. */
  abstract suspend fun permissionState(name: NotificationsHostPermission): NotificationsHostPermissionState

  /** Asks the user for one of the spec's permissions and returns the new state. */
  abstract suspend fun requestPermission(name: NotificationsHostPermission): NotificationsHostPermissionState

  open fun observe(member: SnNotificationsObservable, active: Boolean) {}

  fun emitResponded(detail: NotificationResponse) {
    val w = nativeWriter()
    try {
      detail.write(w)
    } catch (error: Exception) {
      nativeFailed(error)
      return
    }
    nativeEmit(5, w)
  }

  final override val nativeSignatures: Array<String> = arrayOf("()Ljava/lang/String;", "(D)V", "(D)V", "(D)V", "()V", "", "(DI)V", "(DI)V")

  final override fun nativeObserve(slot: Int, active: Boolean, target: Double) {
    when (slot) {
      5 -> observe(SnNotificationsObservable.Responded, active)
    }
  }

  @Keep
  protected fun __sn0(): String {
    return permission()
  }

  @Keep
  protected fun __sn1(call: Double) {
    val r = nativeReader()
    val a0 = NotificationRequest.read(r)
    nativeLaunch(call) {
      show(a0)
      NativeResult.Void
    }
  }

  @Keep
  protected fun __sn2(call: Double) {
    nativeLaunch(call) {
      val value = displayed()
      val w = nativeWriter()
      w.array(value) { x1 -> x1.write(this) }
      NativeResult.Bytes(w.bytes())
    }
  }

  @Keep
  protected fun __sn3(call: Double) {
    nativeLaunch(call) {
      val value = scheduled()
      val w = nativeWriter()
      w.array(value) { x1 -> this.string(x1) }
      NativeResult.Bytes(w.bytes())
    }
  }

  @Keep
  protected fun __sn4() {
    val r = nativeReader()
    val a0 = r.array { this.string() }
    close(a0)
  }

  @Keep
  protected fun __sn6(call: Double, a0: Int) {
    nativeLaunch(call) {
      NativeResult.Number(permissionState(nativeEnum(NotificationsHostPermission.entries, a0)).ordinal.toDouble())
    }
  }

  @Keep
  protected fun __sn7(call: Double, a0: Int) {
    nativeLaunch(call) {
      NativeResult.Number(requestPermission(nativeEnum(NotificationsHostPermission.entries, a0)).ordinal.toDouble())
    }
  }
}
