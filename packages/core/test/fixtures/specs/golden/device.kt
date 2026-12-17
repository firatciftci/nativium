// Generated from device.native.ts by Nativium. Edits are overwritten.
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

enum class ImpactStyle(val value: String) {
  Light("light"),
  Medium("medium"),
  Heavy("heavy"),
}

data class DeviceTickDetail(
  val count: Int,
) : NativeRecord {
  override fun write(w: NativeWriter) {
    w.int(this.count)
  }

  companion object {
    fun read(r: NativeReader): DeviceTickDetail = DeviceTickDetail(count = r.int())
  }
}

enum class DeviceObservable {
  Tick,
}

/** The device's model, haptics, and battery. */
abstract class DeviceSpec : NativeModule("Device", "402cc1d24cd78180") {
  /** Plays one haptic impact. */
  abstract fun haptic(style: ImpactStyle)

  /** The device's model name. */
  abstract fun model(): String

  /** The battery level, from 0 to 1. */
  abstract suspend fun battery(): Double

  open fun observe(member: DeviceObservable, active: Boolean) {}

  /** Fires once a second while something listens. */
  fun emitTick(detail: DeviceTickDetail) {
    val w = nativeWriter()
    try {
      detail.write(w)
    } catch (error: Exception) {
      nativeFailed(error)
      return
    }
    nativeEmit(3, w)
  }

  final override val nativeSignatures: Array<String> = arrayOf("(I)V", "()Ljava/lang/String;", "(D)V", "")

  final override fun nativeObserve(slot: Int, active: Boolean, target: Double) {
    when (slot) {
      3 -> observe(DeviceObservable.Tick, active)
    }
  }

  @Keep
  protected fun __sn0(a0: Int) {
    haptic(nativeEnum(ImpactStyle.entries, a0))
  }

  @Keep
  protected fun __sn1(): String {
    return model()
  }

  @Keep
  protected fun __sn2(call: Double) {
    nativeLaunch(call) {
      NativeResult.Number(battery())
    }
  }
}
