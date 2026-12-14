// Generated from credentials.native.ts by Nativium. Edits are overwritten.
package dev.nativium.specs

import androidx.annotation.Keep
import dev.nativium.BlobRef
import dev.nativium.DOMException
import dev.nativium.JSFunction
import dev.nativium.JSONValue
import dev.nativium.NativeModule
import dev.nativium.NativeObject
import dev.nativium.NativeReader
import dev.nativium.NativeRecord
import dev.nativium.NativeResult
import dev.nativium.NativeWriter
import dev.nativium.nativeEnum
import kotlinx.coroutines.flow.Flow

internal abstract class SnCredentialsSpec : NativeModule("sn.credentials", "c87094eea3ebc6ee") {
  abstract suspend fun isAvailable(): Boolean

  abstract suspend fun create(request: String): String

  abstract suspend fun get(request: String): String

  abstract fun cancel()

  final override val nativeSignatures: Array<String> = arrayOf("(D)V", "(DLjava/lang/String;)V", "(DLjava/lang/String;)V", "()V")

  @Keep
  protected fun __sn0(call: Double) {
    nativeLaunch(call) {
      NativeResult.Bool(isAvailable())
    }
  }

  @Keep
  protected fun __sn1(call: Double, a0: String) {
    nativeLaunch(call) {
      NativeResult.Text(create(a0))
    }
  }

  @Keep
  protected fun __sn2(call: Double, a0: String) {
    nativeLaunch(call) {
      NativeResult.Text(get(a0))
    }
  }

  @Keep
  protected fun __sn3() {
    cancel()
  }
}
