// Generated from push.native.ts by Nativium. Edits are overwritten.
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

internal data class PushDelivery(
  val id: String,
  val subscription: String,
  val payload: String,
) : NativeRecord {
  override fun write(w: NativeWriter) {
    w.string(this.id)
    w.string(this.subscription)
    w.string(this.payload)
  }

  companion object {
    fun read(r: NativeReader): PushDelivery = PushDelivery(id = r.string(), subscription = r.string(), payload = r.string())
  }
}

internal enum class SnPushObservable {
  Received,
}

internal abstract class SnPushSpec : NativeModule("sn.push", "f060149f6dbd405f") {
  abstract suspend fun register(): String

  abstract suspend fun unregister()

  abstract fun finish(id: String)

  open fun observe(member: SnPushObservable, active: Boolean) {}

  fun emitReceived(detail: PushDelivery) {
    val w = nativeWriter()
    try {
      detail.write(w)
    } catch (error: Exception) {
      nativeFailed(error)
      return
    }
    nativeEmit(3, w)
  }

  final override val nativeSignatures: Array<String> = arrayOf("(D)V", "(D)V", "(Ljava/lang/String;)V", "")

  final override fun nativeObserve(slot: Int, active: Boolean, target: Double) {
    when (slot) {
      3 -> observe(SnPushObservable.Received, active)
    }
  }

  @Keep
  protected fun __sn0(call: Double) {
    nativeLaunch(call) {
      NativeResult.Text(register())
    }
  }

  @Keep
  protected fun __sn1(call: Double) {
    nativeLaunch(call) {
      unregister()
      NativeResult.Void
    }
  }

  @Keep
  protected fun __sn2(a0: String) {
    finish(a0)
  }
}
