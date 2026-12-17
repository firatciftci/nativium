// Generated from sensors.native.ts by Nativium. Edits are overwritten.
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

internal enum class SensorKind(val value: String) {
  Accelerometer("accelerometer"),
  LinearAcceleration("linear-acceleration"),
  Gravity("gravity"),
  Gyroscope("gyroscope"),
  AbsoluteOrientation("absolute-orientation"),
  RelativeOrientation("relative-orientation"),
}

internal data class SensorSample(
  val kind: SensorKind,
  val x: Double,
  val y: Double,
  val z: Double,
  val w: Double,
) : NativeRecord {
  override fun write(w: NativeWriter) {
    w.u8(this.kind.ordinal)
    w.f64(this.x)
    w.f64(this.y)
    w.f64(this.z)
    w.f64(this.w)
  }

  companion object {
    fun read(r: NativeReader): SensorSample = SensorSample(kind = nativeEnum(SensorKind.entries, r.u8()), x = r.f64(), y = r.f64(), z = r.f64(), w = r.f64())
  }
}

internal enum class SnSensorsObservable {
  Sampled,
}

internal abstract class SnSensorsSpec : NativeModule("sn.sensors", "f5bed3e824098f69") {
  abstract fun has(kind: SensorKind): Boolean

  abstract fun start(kind: SensorKind, frequency: Double)

  abstract fun stop(kind: SensorKind)

  open fun observe(member: SnSensorsObservable, active: Boolean) {}

  fun emitSampled(detail: SensorSample) {
    val w = nativeWriter()
    try {
      detail.write(w)
    } catch (error: Exception) {
      nativeFailed(error)
      return
    }
    nativeEmit(3, w)
  }

  final override val nativeSignatures: Array<String> = arrayOf("(I)Z", "(ID)V", "(I)V", "")

  final override fun nativeObserve(slot: Int, active: Boolean, target: Double) {
    when (slot) {
      3 -> observe(SnSensorsObservable.Sampled, active)
    }
  }

  @Keep
  protected fun __sn0(a0: Int): Boolean {
    return has(nativeEnum(SensorKind.entries, a0))
  }

  @Keep
  protected fun __sn1(a0: Int, a1: Double) {
    start(nativeEnum(SensorKind.entries, a0), a1)
  }

  @Keep
  protected fun __sn2(a0: Int) {
    stop(nativeEnum(SensorKind.entries, a0))
  }
}
