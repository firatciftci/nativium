// Generated from launch.native.ts by Nativium. Edits are overwritten.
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

internal data class LaunchFile(
  val path: String,
  val name: String,
  val type: String,
) : NativeRecord {
  override fun write(w: NativeWriter) {
    w.string(this.path)
    w.string(this.name)
    w.string(this.type)
  }

  companion object {
    fun read(r: NativeReader): LaunchFile = LaunchFile(path = r.string(), name = r.string(), type = r.string())
  }
}

internal data class LaunchRecord(
  val url: String,
  val isShare: Boolean,
  val title: String,
  val text: String,
  val files: List<LaunchFile>,
  val target: String,
) : NativeRecord {
  override fun write(w: NativeWriter) {
    w.string(this.url)
    w.bool(this.isShare)
    w.string(this.title)
    w.string(this.text)
    w.array(this.files) { x1 -> x1.write(this) }
    w.string(this.target)
  }

  companion object {
    fun read(r: NativeReader): LaunchRecord = LaunchRecord(url = r.string(), isShare = r.bool(), title = r.string(), text = r.string(), files = r.array { LaunchFile.read(this) }, target = r.string())
  }
}

internal enum class SnLaunchObservable {
  Focused,
}

internal abstract class SnLaunchSpec : NativeModule("sn.launch", "7fb2d2a0233ce692") {
  abstract suspend fun take(): List<LaunchRecord>

  open fun observe(member: SnLaunchObservable, active: Boolean) {}

  fun emitFocused(detail: LaunchRecord) {
    val w = nativeWriter()
    try {
      detail.write(w)
    } catch (error: Exception) {
      nativeFailed(error)
      return
    }
    nativeEmit(1, w)
  }

  final override val nativeSignatures: Array<String> = arrayOf("(D)V", "")

  final override fun nativeObserve(slot: Int, active: Boolean, target: Double) {
    when (slot) {
      1 -> observe(SnLaunchObservable.Focused, active)
    }
  }

  @Keep
  protected fun __sn0(call: Double) {
    nativeLaunch(call) {
      val value = take()
      val w = nativeWriter()
      w.array(value) { x1 -> x1.write(this) }
      NativeResult.Bytes(w.bytes())
    }
  }
}
