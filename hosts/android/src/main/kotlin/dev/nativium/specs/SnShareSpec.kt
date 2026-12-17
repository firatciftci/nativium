// Generated from share.native.ts by Nativium. Edits are overwritten.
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

internal abstract class SnShareSpec : NativeModule("sn.share", "909efcd22feab8fa") {
  abstract suspend fun share(title: String, text: String, url: String, files: List<BlobRef>): Boolean

  abstract fun dismiss()

  final override val nativeSignatures: Array<String> = arrayOf("(DLjava/lang/String;Ljava/lang/String;Ljava/lang/String;)V", "()V")

  @Keep
  protected fun __sn0(call: Double, a0: String, a1: String, a2: String) {
    val r = nativeReader()
    val a3 = r.array { this.file() }
    nativeLaunch(call) {
      NativeResult.Bool(share(a0, a1, a2, a3))
    }
  }

  @Keep
  protected fun __sn1() {
    dismiss()
  }
}
