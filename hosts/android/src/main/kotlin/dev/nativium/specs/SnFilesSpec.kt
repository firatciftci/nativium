// Generated from files.native.ts by Nativium. Edits are overwritten.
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

internal data class PickedFiles(
  val node: Double,
  val files: List<BlobRef>? = null,
) : NativeRecord {
  override fun write(w: NativeWriter) {
    w.f64(this.node)
    w.optional(this.files) { x1 -> this.array(x1) { x2 -> this.file(x2) } }
  }

  companion object {
    fun read(r: NativeReader): PickedFiles = PickedFiles(node = r.f64(), files = r.optional { this.array { this.file() } })
  }
}

internal enum class SnFilesObservable {
  Picked,
}

internal abstract class SnFilesSpec : NativeModule("sn.files", "8b4cca50b20ec548") {
  abstract fun pick(node: Double, accept: String, isMultiple: Boolean, capture: String?)

  abstract fun complete(files: List<BlobRef>): Boolean

  abstract fun save(file: BlobRef)

  open fun observe(member: SnFilesObservable, active: Boolean) {}

  fun emitPicked(detail: PickedFiles) {
    val w = nativeWriter()
    try {
      detail.write(w)
    } catch (error: Exception) {
      nativeFailed(error)
      return
    }
    nativeEmit(3, w)
  }

  final override val nativeSignatures: Array<String> = arrayOf("(DLjava/lang/String;Z)V", "()Z", "()V", "")

  final override fun nativeObserve(slot: Int, active: Boolean, target: Double) {
    when (slot) {
      3 -> observe(SnFilesObservable.Picked, active)
    }
  }

  @Keep
  protected fun __sn0(a0: Double, a1: String, a2: Boolean) {
    val r = nativeReader()
    val a3 = r.optional { this.string() }
    pick(a0, a1, a2, a3)
  }

  @Keep
  protected fun __sn1(): Boolean {
    val r = nativeReader()
    val a0 = r.array { this.file() }
    return complete(a0)
  }

  @Keep
  protected fun __sn2() {
    val r = nativeReader()
    val a0 = r.file()
    save(a0)
  }
}
