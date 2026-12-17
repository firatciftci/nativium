// Generated from gamepad.native.ts by Nativium. Edits are overwritten.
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

internal enum class GamepadVibration(val value: String) {
  None("none"),
  DualRumble("dual-rumble"),
  TriggerRumble("trigger-rumble"),
}

internal data class GamepadButtonState(
  val value: Double,
  val pressed: Boolean,
) : NativeRecord {
  override fun write(w: NativeWriter) {
    w.f64(this.value)
    w.bool(this.pressed)
  }

  companion object {
    fun read(r: NativeReader): GamepadButtonState = GamepadButtonState(value = r.f64(), pressed = r.bool())
  }
}

internal data class GamepadState(
  val index: Int,
  val id: String,
  val isStandard: Boolean,
  val axes: List<Double>,
  val buttons: List<GamepadButtonState>,
  val vibration: GamepadVibration,
) : NativeRecord {
  override fun write(w: NativeWriter) {
    w.int(this.index)
    w.string(this.id)
    w.bool(this.isStandard)
    w.array(this.axes) { x1 -> this.f64(x1) }
    w.array(this.buttons) { x1 -> x1.write(this) }
    w.u8(this.vibration.ordinal)
  }

  companion object {
    fun read(r: NativeReader): GamepadState = GamepadState(index = r.int(), id = r.string(), isStandard = r.bool(), axes = r.array { this.f64() }, buttons = r.array { GamepadButtonState.read(this) }, vibration = nativeEnum(GamepadVibration.entries, r.u8()))
  }
}

internal enum class SnGamepadObservable {
  Changed,
}

internal abstract class SnGamepadSpec : NativeModule("sn.gamepad", "9d15fd6c6b390ef5") {
  abstract fun activate(isActive: Boolean)

  abstract fun sample(): List<GamepadState>

  abstract fun vibrate(index: Int, strong: Double, weak: Double, leftTrigger: Double, rightTrigger: Double)

  open fun observe(member: SnGamepadObservable, active: Boolean) {}

  fun emitChanged(detail: Double) {
    val w = nativeWriter()
    try {
      w.f64(detail)
    } catch (error: Exception) {
      nativeFailed(error)
      return
    }
    nativeEmit(3, w)
  }

  final override val nativeSignatures: Array<String> = arrayOf("(Z)V", "()[B", "(IDDDD)V", "")

  final override fun nativeObserve(slot: Int, active: Boolean, target: Double) {
    when (slot) {
      3 -> observe(SnGamepadObservable.Changed, active)
    }
  }

  @Keep
  protected fun __sn0(a0: Boolean) {
    activate(a0)
  }

  @Keep
  protected fun __sn1(): ByteArray {
    val value = sample()
    val w = nativeWriter()
    w.array(value) { x1 -> x1.write(this) }
    return w.bytes()
  }

  @Keep
  protected fun __sn2(a0: Int, a1: Double, a2: Double, a3: Double, a4: Double) {
    vibrate(a0, a1, a2, a3, a4)
  }
}
