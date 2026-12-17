// Generated from extension-storage.native.ts by Nativium. Edits are overwritten.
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

internal abstract class SnExtensionStorageSpec : NativeModule("sn.extensionStorage", "617dbcf05de87be9") {
  abstract fun get(key: String): JSONValue

  abstract fun set(key: String, value: JSONValue)

  abstract fun delete(key: String)

  abstract fun keys(): List<String>

  abstract fun reloadWidgets(kind: String)

  final override val nativeSignatures: Array<String> = arrayOf("(Ljava/lang/String;)[B", "(Ljava/lang/String;)V", "(Ljava/lang/String;)V", "()[B", "(Ljava/lang/String;)V")

  @Keep
  protected fun __sn0(a0: String): ByteArray {
    val value = get(a0)
    val w = nativeWriter()
    w.json(value)
    return w.bytes()
  }

  @Keep
  protected fun __sn1(a0: String) {
    val r = nativeReader()
    val a1 = r.json()
    set(a0, a1)
  }

  @Keep
  protected fun __sn2(a0: String) {
    delete(a0)
  }

  @Keep
  protected fun __sn3(): ByteArray {
    val value = keys()
    val w = nativeWriter()
    w.array(value) { x1 -> this.string(x1) }
    return w.bytes()
  }

  @Keep
  protected fun __sn4(a0: String) {
    reloadWidgets(a0)
  }
}
