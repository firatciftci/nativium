// Generated from identity.native.ts by Nativium. Edits are overwritten.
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

internal abstract class SnIdentitySpec : NativeModule("sn.identity", "ea77deefc3afa725") {
  abstract suspend fun choose(request: String): Double

  abstract suspend fun signIn(url: String): String

  abstract fun cancel()

  final override val nativeSignatures: Array<String> = arrayOf("(DLjava/lang/String;)V", "(DLjava/lang/String;)V", "()V")

  @Keep
  protected fun __sn0(call: Double, a0: String) {
    nativeLaunch(call) {
      NativeResult.Number(choose(a0))
    }
  }

  @Keep
  protected fun __sn1(call: Double, a0: String) {
    nativeLaunch(call) {
      NativeResult.Text(signIn(a0))
    }
  }

  @Keep
  protected fun __sn2() {
    cancel()
  }
}
