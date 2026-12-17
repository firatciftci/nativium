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
import dev.nativium.NativeWriter
import dev.nativium.nativeEnum
import kotlinx.coroutines.flow.Flow

internal abstract class SnAuthSpec : NativeModule("sn.auth", "1b1384e69b5b2982") {
  abstract suspend fun start(url: String, callback: String): String

  abstract fun cancel()

  final override val nativeSignatures: Array<String> = arrayOf("(DLjava/lang/String;Ljava/lang/String;)V", "()V")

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
}
