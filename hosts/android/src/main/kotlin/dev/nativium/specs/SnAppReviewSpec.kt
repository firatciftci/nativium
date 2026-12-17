// Generated from app-review.native.ts by Nativium. Edits are overwritten.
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

internal abstract class SnAppReviewSpec : NativeModule("sn.appReview", "ad0b86eb83081f74") {
  abstract fun canRequestReview(): Boolean

  abstract suspend fun requestReview()

  final override val nativeSignatures: Array<String> = arrayOf("()Z", "(D)V")

  @Keep
  protected fun __sn0(): Boolean {
    return canRequestReview()
  }

  @Keep
  protected fun __sn1(call: Double) {
    nativeLaunch(call) {
      requestReview()
      NativeResult.Void
    }
  }
}
