// Generated from uploads.native.ts by Nativium. Edits are overwritten.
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

internal abstract class SnUploadsSpec : NativeModule("sn.uploads", "acc484c4fd02a63c") {
  abstract fun start(id: Double, method: String, url: String, headers: List<List<String>>, hasCredentials: Boolean)

  abstract fun write(id: Double, data: java.nio.ByteBuffer)

  abstract fun end(id: Double)

  final override val nativeSignatures: Array<String> = arrayOf("(DLjava/lang/String;Ljava/lang/String;Z)V", "(DLjava/nio/ByteBuffer;)V", "(D)V")

  @Keep
  protected fun __sn0(a0: Double, a1: String, a2: String, a4: Boolean) {
    val r = nativeReader()
    val a3 = r.array { this.array { this.string() } }
    start(a0, a1, a2, a3, a4)
  }

  @Keep
  protected fun __sn1(a0: Double, a1: java.nio.ByteBuffer) {
    write(a0, a1)
  }

  @Keep
  protected fun __sn2(a0: Double) {
    end(a0)
  }
}
