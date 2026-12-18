package dev.nativium

import dev.nativium.specs.GamepadButtonState
import dev.nativium.specs.GamepadState
import dev.nativium.specs.GamepadVibration
import dev.nativium.specs.SnGamepadObservable
import dev.nativium.specs.SnGamepadSpec

internal class GamepadHost : SnGamepadSpec() {
  private val pressedThreshold = 30f / 255f

  override fun activate(isActive: Boolean) {
    Gamepads.attach(this, context)
    Gamepads.activate(this, isActive)
  }

  override fun sample(): List<GamepadState> {
    Gamepads.attach(this, context)
    return Gamepads.sample().map { device ->
      val length = minOf(device.mappings.buttonsLength, device.buttons.size)
      GamepadState(
        index = device.index,
        id = "%s (%sVendor: %04x Product: %04x)".format(device.name, if (device.isStandard) "STANDARD GAMEPAD " else "", device.vendorId, device.productId),
        isStandard = device.isStandard,
        axes = device.axes.map { it.toDouble() },
        buttons = (0 until length).map { GamepadButtonState(value = device.buttons[it].toDouble(), pressed = device.buttons[it] > pressedThreshold) },
        vibration = if (device.hasDualRumble) GamepadVibration.DualRumble else GamepadVibration.None,
      )
    }
  }

  override fun vibrate(index: Int, strong: Double, weak: Double, leftTrigger: Double, rightTrigger: Double) {
    Gamepads.device(index)?.vibrate(strong, weak)
  }

  override fun observe(member: SnGamepadObservable, active: Boolean) {
    Gamepads.listen(this, if (active) ({ emitChanged(0.0) }) else null)
  }

  override fun detach() {
    Gamepads.detach(this)
  }
}
