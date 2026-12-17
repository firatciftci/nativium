// Generated from auth.native.ts by Nativium. Edits are overwritten.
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

internal abstract class SnAuthSpec : NativeModule("sn.auth", "6e0333ab95b5577e") {
  abstract suspend fun start(url: String, callback: String): String

  abstract fun cancel()

  abstract fun scheme(): String

  final override val nativeSignatures: Array<String> = arrayOf("(DLjava/lang/String;Ljava/lang/String;)V", "()V", "()Ljava/lang/String;")

  @Keep
  protected fun __sn0(call: Double, a0: String, a1: String) {
    nativeLaunch(call) {
      NativeResult.Text(start(a0, a1))
    }
  }

  @Keep
  protected fun __sn1() {
    cancel()
  }

  @Keep
  protected fun __sn2(): String {
    return scheme()
  }
}
