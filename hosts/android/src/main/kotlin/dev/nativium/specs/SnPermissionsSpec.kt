// Generated from permissions.native.ts by Nativium. Edits are overwritten.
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

internal abstract class SnPermissionsSpec : NativeModule("sn.permissions", "e0268493e94d329d") {
  abstract suspend fun openSettings()

  final override val nativeSignatures: Array<String> = arrayOf("(D)V")

  @Keep
  protected fun __sn0(call: Double) {
    nativeLaunch(call) {
      openSettings()
      NativeResult.Void
    }
  }
}
