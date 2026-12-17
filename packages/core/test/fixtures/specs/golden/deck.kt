// Generated from deck.native.ts by Nativium. Edits are overwritten.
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

data class Shelf(
  val sessions: List<SessionSpec>,
) : NativeRecord {
  override fun write(w: NativeWriter) {
    w.array(this.sessions) { x1 -> this.obj(x1) }
  }

  companion object {
    fun read(r: NativeReader): Shelf = Shelf(sessions = r.array { this.obj<SessionSpec>() })
  }
}

/** Holds sessions that another spec declares. */
abstract class DeckSpec : NativeModule("Deck", "f2d0db79933241fe") {
  abstract fun hold(session: SessionSpec): Int

  abstract fun shelf(): Shelf

  abstract suspend fun first(): SessionSpec?

  final override val nativeSignatures: Array<String> = arrayOf("(D)I", "()[B", "(D)V")

  @Keep
  protected fun __sn0(a0: Double): Int {
    val b0 = nativeRequire<SessionSpec>(a0)
    return hold(b0)
  }

  @Keep
  protected fun __sn1(): ByteArray {
    val value = shelf()
    val w = nativeWriter()
    value.write(w)
    return w.bytes()
  }

  @Keep
  protected fun __sn2(call: Double) {
    nativeLaunch(call) {
      NativeResult.Number(nativeSend(first()))
    }
  }
}
