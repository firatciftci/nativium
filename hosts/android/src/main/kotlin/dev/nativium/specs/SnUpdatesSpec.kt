// Generated from updates.native.ts by Nativium. Edits are overwritten.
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

internal data class BundleVersion(
  val id: String,
  val created: String,
) : NativeRecord {
  override fun write(w: NativeWriter) {
    w.string(this.id)
    w.string(this.created)
  }

  companion object {
    fun read(r: NativeReader): BundleVersion = BundleVersion(id = r.string(), created = r.string())
  }
}

internal abstract class SnUpdatesSpec : NativeModule("sn.updates", "9185f76e6d3e42b9") {
  abstract fun active(): BundleVersion?

  abstract fun waiting(): BundleVersion?

  abstract suspend fun check(): BundleVersion?

  abstract fun ready()

  final override val nativeSignatures: Array<String> = arrayOf("()[B", "()[B", "(D)V", "()V")

  @Keep
  protected fun __sn0(): ByteArray {
    val value = active()
    val w = nativeWriter()
    w.optional(value) { x1 -> x1.write(this) }
    return w.bytes()
  }

  @Keep
  protected fun __sn1(): ByteArray {
    val value = waiting()
    val w = nativeWriter()
    w.optional(value) { x1 -> x1.write(this) }
    return w.bytes()
  }

  @Keep
  protected fun __sn2(call: Double) {
    nativeLaunch(call) {
      val value = check()
      val w = nativeWriter()
      w.optional(value) { x1 -> x1.write(this) }
      NativeResult.Bytes(w.bytes())
    }
  }

  @Keep
  protected fun __sn3() {
    ready()
  }
}
