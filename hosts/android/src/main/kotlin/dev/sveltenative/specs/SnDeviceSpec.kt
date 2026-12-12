// Generated from device.native.ts by Svelte Native. Edits are overwritten.
package dev.sveltenative.specs

import androidx.annotation.Keep
import dev.sveltenative.BlobRef
import dev.sveltenative.DOMException
import dev.sveltenative.JSFunction
import dev.sveltenative.JSONValue
import dev.sveltenative.NativeModule
import dev.sveltenative.NativeObject
import dev.sveltenative.NativeReader
import dev.sveltenative.NativeRecord
import dev.sveltenative.NativeResult
import dev.sveltenative.NativeWriter
import dev.sveltenative.nativeEnum
import kotlinx.coroutines.flow.Flow

internal data class OrientationReading(
  val type: String,
  val angle: Double,
) : NativeRecord {
  override fun write(w: NativeWriter) {
    w.string(this.type)
    w.f64(this.angle)
  }

  companion object {
    fun read(r: NativeReader): OrientationReading = OrientationReading(type = r.string(), angle = r.f64())
  }
}

internal data class BatteryReading(
  val charging: Boolean,
  val chargingTime: Double,
  val dischargingTime: Double,
  val level: Double,
) : NativeRecord {
  override fun write(w: NativeWriter) {
    w.bool(this.charging)
    w.f64(this.chargingTime)
    w.f64(this.dischargingTime)
    w.f64(this.level)
  }

  companion object {
    fun read(r: NativeReader): BatteryReading = BatteryReading(charging = r.bool(), chargingTime = r.f64(), dischargingTime = r.f64(), level = r.f64())
  }
}

internal data class NetworkReading(
  val type: String,
  val rtt: Double,
  val downlink: Double,
  val downlinkMax: Double,
  val saveData: Boolean,
) : NativeRecord {
  override fun write(w: NativeWriter) {
    w.string(this.type)
    w.f64(this.rtt)
    w.f64(this.downlink)
    w.f64(this.downlinkMax)
    w.bool(this.saveData)
  }

  companion object {
    fun read(r: NativeReader): NetworkReading = NetworkReading(type = r.string(), rtt = r.f64(), downlink = r.f64(), downlinkMax = r.f64(), saveData = r.bool())
  }
}

internal enum class SnDeviceObservable {
  BatteryChanged,
  NetworkChanged,
}

internal abstract class SnDeviceSpec : NativeModule("sn.device", "e0fd0ac57599be73") {
  abstract fun vibrate(pattern: List<Double>)

  abstract fun keepAwake(isAwake: Boolean)

  abstract fun fullscreen(isActive: Boolean, hasNavigation: Boolean)

  abstract fun orientation(): OrientationReading

  abstract suspend fun lockOrientation(type: String)

  abstract fun unlockOrientation()

  abstract fun battery(): BatteryReading

  abstract fun network(): NetworkReading

  abstract fun setBadge(count: Double?)

  open fun observe(member: SnDeviceObservable, active: Boolean) {}

  fun emitBatteryChanged(detail: BatteryReading) {
    val w = nativeWriter()
    try {
      detail.write(w)
    } catch (error: Exception) {
      nativeFailed(error)
      return
    }
    nativeEmit(9, w)
  }

  fun emitNetworkChanged(detail: NetworkReading) {
    val w = nativeWriter()
    try {
      detail.write(w)
    } catch (error: Exception) {
      nativeFailed(error)
      return
    }
    nativeEmit(10, w)
  }

  final override val nativeSignatures: Array<String> = arrayOf("()V", "(Z)V", "(ZZ)V", "()[B", "(DLjava/lang/String;)V", "()V", "()[B", "()[B", "()V", "", "")

  final override fun nativeObserve(slot: Int, active: Boolean, target: Double) {
    when (slot) {
      9 -> observe(SnDeviceObservable.BatteryChanged, active)
      10 -> observe(SnDeviceObservable.NetworkChanged, active)
    }
  }

  @Keep
  protected fun __sn0() {
    val r = nativeReader()
    val a0 = r.array { this.f64() }
    vibrate(a0)
  }

  @Keep
  protected fun __sn1(a0: Boolean) {
    keepAwake(a0)
  }

  @Keep
  protected fun __sn2(a0: Boolean, a1: Boolean) {
    fullscreen(a0, a1)
  }

  @Keep
  protected fun __sn3(): ByteArray {
    val value = orientation()
    val w = nativeWriter()
    value.write(w)
    return w.bytes()
  }

  @Keep
  protected fun __sn4(call: Double, a0: String) {
    nativeLaunch(call) {
      lockOrientation(a0)
      NativeResult.Void
    }
  }

  @Keep
  protected fun __sn5() {
    unlockOrientation()
  }

  @Keep
  protected fun __sn6(): ByteArray {
    val value = battery()
    val w = nativeWriter()
    value.write(w)
    return w.bytes()
  }

  @Keep
  protected fun __sn7(): ByteArray {
    val value = network()
    val w = nativeWriter()
    value.write(w)
    return w.bytes()
  }

  @Keep
  protected fun __sn8() {
    val r = nativeReader()
    val a0 = r.optional { this.f64() }
    setBadge(a0)
  }
}
