// Generated from storage.native.ts by Nativium. Edits are overwritten.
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

internal data class StoreEstimate(
  val usage: Double,
  val quota: Double,
) : NativeRecord {
  override fun write(w: NativeWriter) {
    w.f64(this.usage)
    w.f64(this.quota)
  }

  companion object {
    fun read(r: NativeReader): StoreEstimate = StoreEstimate(usage = r.f64(), quota = r.f64())
  }
}

internal abstract class SnStorageSpec : NativeModule("sn.storage", "1ccc64d1a87889c1") {
  abstract fun session(origin: String): Map<String, String>

  abstract fun setSession(origin: String, key: String, value: String?)

  abstract fun clearSession(origin: String)

  abstract fun sessionVersion(origin: String): Double

  abstract suspend fun read(origin: String, ranges: ByteArray, limit: Double?, isReverse: Boolean): ByteArray

  abstract suspend fun write(origin: String, ops: ByteArray)

  abstract fun estimate(origin: String): StoreEstimate

  final override val nativeSignatures: Array<String> = arrayOf("(Ljava/lang/String;)[B", "(Ljava/lang/String;Ljava/lang/String;)V", "(Ljava/lang/String;)V", "(Ljava/lang/String;)D", "(DLjava/lang/String;Z)V", "(DLjava/lang/String;)V", "(Ljava/lang/String;)[B")

  @Keep
  protected fun __sn0(a0: String): ByteArray {
    val value = session(a0)
    val w = nativeWriter()
    w.map(value) { x1 -> this.string(x1) }
    return w.bytes()
  }

  @Keep
  protected fun __sn1(a0: String, a1: String) {
    val r = nativeReader()
    val a2 = r.optional { this.string() }
    setSession(a0, a1, a2)
  }

  @Keep
  protected fun __sn2(a0: String) {
    clearSession(a0)
  }

  @Keep
  protected fun __sn3(a0: String): Double {
    return sessionVersion(a0)
  }

  @Keep
  protected fun __sn4(call: Double, a0: String, a3: Boolean) {
    val r = nativeReader()
    val a1 = r.buffer()
    val a2 = r.optional { this.f64() }
    nativeLaunch(call) {
      val value = read(a0, a1, a2, a3)
      val w = nativeWriter()
      w.buffer(value)
      NativeResult.Bytes(w.bytes())
    }
  }

  @Keep
  protected fun __sn5(call: Double, a0: String) {
    val r = nativeReader()
    val a1 = r.buffer()
    nativeLaunch(call) {
      write(a0, a1)
      NativeResult.Void
    }
  }

  @Keep
  protected fun __sn6(a0: String): ByteArray {
    val value = estimate(a0)
    val w = nativeWriter()
    value.write(w)
    return w.bytes()
  }
}
