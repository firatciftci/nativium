// Generated from secure-storage.native.ts by Nativium. Edits are overwritten.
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

internal abstract class SnSecureStorageSpec : NativeModule("sn.secureStorage", "43dc40b1cf14dacc") {
  abstract suspend fun get(key: String, prompt: String): String?

  abstract suspend fun set(key: String, value: String, isProtected: Boolean)

  abstract suspend fun delete(key: String)

  abstract fun canAuthenticate(): Boolean

  final override val nativeSignatures: Array<String> = arrayOf("(DLjava/lang/String;Ljava/lang/String;)V", "(DLjava/lang/String;Ljava/lang/String;Z)V", "(DLjava/lang/String;)V", "()Z")

  @Keep
  protected fun __sn0(call: Double, a0: String, a1: String) {
    nativeLaunch(call) {
      val value = get(a0, a1)
      val w = nativeWriter()
      w.optional(value) { x1 -> this.string(x1) }
      NativeResult.Bytes(w.bytes())
    }
  }

  @Keep
  protected fun __sn1(call: Double, a0: String, a1: String, a2: Boolean) {
    nativeLaunch(call) {
      set(a0, a1, a2)
      NativeResult.Void
    }
  }

  @Keep
  protected fun __sn2(call: Double, a0: String) {
    nativeLaunch(call) {
      delete(a0)
      NativeResult.Void
    }
  }

  @Keep
  protected fun __sn3(): Boolean {
    return canAuthenticate()
  }
}
