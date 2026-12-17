// Generated from codec.native.ts by Nativium. Edits are overwritten.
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

data class Quaternion(
  val x: Double,
  val y: Double,
  val z: Double,
  val w: Double,
) : NativeRecord {
  override fun write(w: NativeWriter) {
    w.f64(this.x)
    w.f64(this.y)
    w.f64(this.z)
    w.f64(this.w)
  }

  companion object {
    fun read(r: NativeReader): Quaternion = Quaternion(x = r.f64(), y = r.f64(), z = r.f64(), w = r.f64())
  }
}

data class Sample(
  val r: String,
  val w: List<Double>,
  val x: Quaternion? = null,
  val value: Boolean,
) : NativeRecord {
  override fun write(w: NativeWriter) {
    w.string(this.r)
    w.array(this.w) { x1 -> this.f64(x1) }
    w.optional(this.x) { x1 -> x1.write(this) }
    w.bool(this.value)
  }

  companion object {
    fun read(r: NativeReader): Sample = Sample(r = r.string(), w = r.array { this.f64() }, x = r.optional { Quaternion.read(this) }, value = r.bool())
  }
}

enum class CodecObservable {
  Sampled,
}

abstract class CodecSpec : NativeModule("Codec", "f3a3adef4ab1f16b") {
  abstract fun echo(sample: Sample): Sample

  abstract suspend fun mix(r: Double, w: String, value: Quaternion): Quaternion

  open fun observe(member: CodecObservable, active: Boolean) {}

  fun emitSampled(detail: Sample) {
    val w = nativeWriter()
    try {
      detail.write(w)
    } catch (error: Exception) {
      nativeFailed(error)
      return
    }
    nativeEmit(2, w)
  }

  final override val nativeSignatures: Array<String> = arrayOf("()[B", "(DDLjava/lang/String;)V", "")

  final override fun nativeObserve(slot: Int, active: Boolean, target: Double) {
    when (slot) {
      2 -> observe(CodecObservable.Sampled, active)
    }
  }

  @Keep
  protected fun __sn0(): ByteArray {
    val r = nativeReader()
    val a0 = Sample.read(r)
    val value = echo(a0)
    val w = nativeWriter()
    value.write(w)
    return w.bytes()
  }

  @Keep
  protected fun __sn1(call: Double, a0: Double, a1: String) {
    val r = nativeReader()
    val a2 = Quaternion.read(r)
    nativeLaunch(call) {
      val value = mix(a0, a1, a2)
      val w = nativeWriter()
      value.write(w)
      NativeResult.Bytes(w.bytes())
    }
  }
}
