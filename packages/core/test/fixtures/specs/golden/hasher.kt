// Generated from hasher.native.ts by Nativium. Edits are overwritten.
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

data class Digest(
  val hex: String,
  val length: Int,
) : NativeRecord {
  override fun write(w: NativeWriter) {
    w.string(this.hex)
    w.int(this.length)
  }

  companion object {
    fun read(r: NativeReader): Digest = Digest(hex = r.string(), length = r.int())
  }
}

data class HasherProgressDetail(
  val done: Double,
) : NativeRecord {
  override fun write(w: NativeWriter) {
    w.f64(this.done)
  }

  companion object {
    fun read(r: NativeReader): HasherProgressDetail = HasherProgressDetail(done = r.f64())
  }
}

enum class HasherObservable {
  Progress,
}

/** Hashes bytes off the main thread. */
abstract class HasherSpec : NativeModule("Hasher", "26199e748be5e1f8", workers = true) {
  abstract val thread: String

  abstract fun sum(values: List<Double>): Double

  abstract suspend fun digest(data: ByteArray): Digest

  open fun observe(member: HasherObservable, active: Boolean) {}

  fun emitProgress(detail: HasherProgressDetail) {
    val w = nativeWriter()
    try {
      detail.write(w)
    } catch (error: Exception) {
      nativeFailed(error)
      return
    }
    nativeEmit(3, w)
  }

  final override val nativeSignatures: Array<String> = arrayOf("()Ljava/lang/String;", "()D", "(D)V", "")

  final override fun nativeObserve(slot: Int, active: Boolean, target: Double) {
    when (slot) {
      3 -> observe(HasherObservable.Progress, active)
    }
  }

  @Keep
  protected fun __sn0(): String {
    return thread
  }

  @Keep
  protected fun __sn1(): Double {
    val r = nativeReader()
    val a0 = r.array { this.f64() }
    return sum(a0)
  }

  @Keep
  protected fun __sn2(call: Double) {
    val r = nativeReader()
    val a0 = r.buffer()
    nativeLaunch(call) {
      val value = digest(a0)
      val w = nativeWriter()
      value.write(w)
      NativeResult.Bytes(w.bytes())
    }
  }
}
