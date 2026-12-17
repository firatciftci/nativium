// Generated from capture.native.ts by Nativium. Edits are overwritten.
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

internal enum class CaptureKind(val value: String) {
  Audioinput("audioinput"),
  Videoinput("videoinput"),
}

internal enum class CaptureState(val value: String) {
  Granted("granted"),
  Denied("denied"),
  Prompt("prompt"),
}

internal enum class CapturePermission(val value: String) {
  Camera("camera"),
  Microphone("microphone"),
}

internal data class CaptureSource(
  val kind: CaptureKind,
  val id: String,
  val label: String,
  val group: String,
  val facing: String,
  val formats: List<List<Double>>,
) : NativeRecord {
  override fun write(w: NativeWriter) {
    w.u8(this.kind.ordinal)
    w.string(this.id)
    w.string(this.label)
    w.string(this.group)
    w.string(this.facing)
    w.array(this.formats) { x1 -> this.array(x1) { x2 -> this.f64(x2) } }
  }

  companion object {
    fun read(r: NativeReader): CaptureSource = CaptureSource(kind = nativeEnum(CaptureKind.entries, r.u8()), id = r.string(), label = r.string(), group = r.string(), facing = r.string(), formats = r.array { this.array { this.f64() } })
  }
}

internal data class CaptureRequest(
  val width: Int,
  val height: Int,
  val sourceWidth: Int,
  val sourceHeight: Int,
  val frameRate: Double,
  val sampleRate: Int,
  val channelCount: Int,
  val isProcessed: Boolean,
) : NativeRecord {
  override fun write(w: NativeWriter) {
    w.int(this.width)
    w.int(this.height)
    w.int(this.sourceWidth)
    w.int(this.sourceHeight)
    w.f64(this.frameRate)
    w.int(this.sampleRate)
    w.int(this.channelCount)
    w.bool(this.isProcessed)
  }

  companion object {
    fun read(r: NativeReader): CaptureRequest = CaptureRequest(width = r.int(), height = r.int(), sourceWidth = r.int(), sourceHeight = r.int(), frameRate = r.f64(), sampleRate = r.int(), channelCount = r.int(), isProcessed = r.bool())
  }
}

internal enum class SnCaptureObservable {
  Changed,
}

internal abstract class SnCaptureSpec : NativeModule("sn.capture", "f33148853285bb92") {
  abstract fun sources(): List<CaptureSource>

  abstract fun open(id: String, request: CaptureRequest): Int

  abstract fun reconfigure(track: Int, request: CaptureRequest): Boolean

  abstract suspend fun permission(name: CapturePermission, isAsking: Boolean): CaptureState

  open fun observe(member: SnCaptureObservable, active: Boolean) {}

  fun emitChanged(detail: Int) {
    val w = nativeWriter()
    try {
      w.int(detail)
    } catch (error: Exception) {
      nativeFailed(error)
      return
    }
    nativeEmit(4, w)
  }

  final override val nativeSignatures: Array<String> = arrayOf("()[B", "(Ljava/lang/String;)I", "(I)Z", "(DIZ)V", "")

  final override fun nativeObserve(slot: Int, active: Boolean, target: Double) {
    when (slot) {
      4 -> observe(SnCaptureObservable.Changed, active)
    }
  }

  @Keep
  protected fun __sn0(): ByteArray {
    val value = sources()
    val w = nativeWriter()
    w.array(value) { x1 -> x1.write(this) }
    return w.bytes()
  }

  @Keep
  protected fun __sn1(a0: String): Int {
    val r = nativeReader()
    val a1 = CaptureRequest.read(r)
    return open(a0, a1)
  }

  @Keep
  protected fun __sn2(a0: Int): Boolean {
    val r = nativeReader()
    val a1 = CaptureRequest.read(r)
    return reconfigure(a0, a1)
  }

  @Keep
  protected fun __sn3(call: Double, a0: Int, a1: Boolean) {
    nativeLaunch(call) {
      NativeResult.Number(permission(nativeEnum(CapturePermission.entries, a0), a1).ordinal.toDouble())
    }
  }
}
