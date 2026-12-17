// Generated from clipboard.native.ts by Nativium. Edits are overwritten.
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

internal data class ClipboardItem(
  val type: String,
  val data: ByteArray,
) : NativeRecord {
  override fun write(w: NativeWriter) {
    w.string(this.type)
    w.buffer(this.data)
  }

  companion object {
    fun read(r: NativeReader): ClipboardItem = ClipboardItem(type = r.string(), data = r.buffer())
  }
}

internal abstract class SnClipboardSpec : NativeModule("sn.clipboard", "b563a0ab68ce1167") {
  abstract fun write(items: List<ClipboardItem>)

  abstract suspend fun read(): List<ClipboardItem>?

  final override val nativeSignatures: Array<String> = arrayOf("()V", "(D)V")

  @Keep
  protected fun __sn0() {
    val r = nativeReader()
    val a0 = r.array { ClipboardItem.read(this) }
    write(a0)
  }

  @Keep
  protected fun __sn1(call: Double) {
    nativeLaunch(call) {
      val value = read()
      val w = nativeWriter()
      w.optional(value) { x1 -> this.array(x1) { x2 -> x2.write(this) } }
      NativeResult.Bytes(w.bytes())
    }
  }
}
