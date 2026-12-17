// Generated from system.native.ts by Nativium. Edits are overwritten.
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

internal data class SystemVersion(
  val os: String? = null,
  val browser: String? = null,
  val model: String,
) : NativeRecord {
  override fun write(w: NativeWriter) {
    w.optional(this.os) { x1 -> this.string(x1) }
    w.optional(this.browser) { x1 -> this.string(x1) }
    w.string(this.model)
  }

  companion object {
    fun read(r: NativeReader): SystemVersion = SystemVersion(os = r.optional { this.string() }, browser = r.optional { this.string() }, model = r.string())
  }
}

internal enum class SnSystemObservable {
  Online,
  Languages,
  Scaled,
}

internal abstract class SnSystemSpec : NativeModule("sn.system", "03e3d19e39d31c0c") {
  abstract fun version(): SystemVersion

  abstract fun isOnline(): Boolean

  abstract fun scale(): Double

  abstract fun wasDiscarded(): Boolean

  open fun observe(member: SnSystemObservable, active: Boolean) {}

  fun emitOnline(detail: Boolean) {
    val w = nativeWriter()
    try {
      w.bool(detail)
    } catch (error: Exception) {
      nativeFailed(error)
      return
    }
    nativeEmit(4, w)
  }

  fun emitLanguages(detail: List<String>) {
    val w = nativeWriter()
    try {
      w.array(detail) { x1 -> this.string(x1) }
    } catch (error: Exception) {
      nativeFailed(error)
      return
    }
    nativeEmit(5, w)
  }

  fun emitScaled(detail: Double) {
    val w = nativeWriter()
    try {
      w.f64(detail)
    } catch (error: Exception) {
      nativeFailed(error)
      return
    }
    nativeEmit(6, w)
  }

  final override val nativeSignatures: Array<String> = arrayOf("()[B", "()Z", "()D", "()Z", "", "", "")

  final override fun nativeObserve(slot: Int, active: Boolean, target: Double) {
    when (slot) {
      4 -> observe(SnSystemObservable.Online, active)
      5 -> observe(SnSystemObservable.Languages, active)
      6 -> observe(SnSystemObservable.Scaled, active)
    }
  }

  @Keep
  protected fun __sn0(): ByteArray {
    val value = version()
    val w = nativeWriter()
    value.write(w)
    return w.bytes()
  }

  @Keep
  protected fun __sn1(): Boolean {
    return isOnline()
  }

  @Keep
  protected fun __sn2(): Double {
    return scale()
  }

  @Keep
  protected fun __sn3(): Boolean {
    return wasDiscarded()
  }
}
