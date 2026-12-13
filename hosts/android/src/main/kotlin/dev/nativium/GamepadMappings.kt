package dev.nativium

import android.os.Build
import android.view.InputDevice
import android.view.KeyEvent
import android.view.MotionEvent

internal object CanonicalButton {
  const val PRIMARY = 0
  const val SECONDARY = 1
  const val TERTIARY = 2
  const val QUATERNARY = 3
  const val LEFT_SHOULDER = 4
  const val RIGHT_SHOULDER = 5
  const val LEFT_TRIGGER = 6
  const val RIGHT_TRIGGER = 7
  const val BACK_SELECT = 8
  const val START = 9
  const val LEFT_THUMBSTICK = 10
  const val RIGHT_THUMBSTICK = 11
  const val DPAD_UP = 12
  const val DPAD_DOWN = 13
  const val DPAD_LEFT = 14
  const val DPAD_RIGHT = 15
  const val META = 16
  const val COUNT = 17
}

internal object CanonicalAxis {
  const val LEFT_STICK_X = 0
  const val LEFT_STICK_Y = 1
  const val RIGHT_STICK_X = 2
  const val RIGHT_STICK_Y = 3
  const val COUNT = 4
}

internal abstract class GamepadMappings {
  open val isStandard: Boolean get() = true
  open val buttonsLength: Int get() = CanonicalButton.COUNT
  open val axesLength: Int get() = CanonicalAxis.COUNT

  abstract fun map(axes: FloatArray, buttons: FloatArray, rawAxes: FloatArray, rawButtons: FloatArray)

  open fun reset(rawAxes: FloatArray, rawButtons: FloatArray) {}

  private class AmazonFire : GamepadMappings() {
    override fun map(axes: FloatArray, buttons: FloatArray, rawAxes: FloatArray, rawButtons: FloatArray) {
      xyab(buttons, rawButtons)
      triggerButtonsToTopShoulder(buttons, rawButtons)
      thumbsticks(buttons, rawButtons)
      startSelectMeta(buttons, rawButtons)
      pedalsToBottomShoulder(buttons, rawAxes)
      hatToDpad(buttons, rawAxes)
      xyAxes(axes, rawAxes)
      zrzToRightStick(axes, rawAxes)
    }
  }

  private class XboxCompatible : GamepadMappings() {
    override fun map(axes: FloatArray, buttons: FloatArray, rawAxes: FloatArray, rawButtons: FloatArray) {
      xyab(buttons, rawButtons)
      triggerButtonsToTopShoulder(buttons, rawButtons)
      thumbsticks(buttons, rawButtons)
      startSelectMeta(buttons, rawButtons)
      triggerAxesToBottomShoulder(buttons, rawAxes)
      hatToDpad(buttons, rawAxes)
      xyAxes(axes, rawAxes)
      zrzToRightStick(axes, rawAxes)
    }
  }

  private class SnakebyteIDroidCon(axes: IntArray) : GamepadMappings() {
    private val isAnalog = MotionEvent.AXIS_RX in axes

    override val buttonsLength: Int get() = CanonicalButton.COUNT - 1

    override fun map(axes: FloatArray, buttons: FloatArray, rawAxes: FloatArray, rawButtons: FloatArray) {
      xyab(buttons, rawButtons)
      triggerButtonsToTopShoulder(buttons, rawButtons)
      startSelectMeta(buttons, rawButtons)
      xyAxes(axes, rawAxes)
      hatToDpad(buttons, rawAxes)
      buttons[CanonicalButton.LEFT_THUMBSTICK] = maxOf(rawButtons[KeyEvent.KEYCODE_BUTTON_THUMBL], rawButtons[KeyEvent.KEYCODE_BUTTON_C])
      buttons[CanonicalButton.RIGHT_THUMBSTICK] = maxOf(rawButtons[KeyEvent.KEYCODE_BUTTON_THUMBR], rawButtons[KeyEvent.KEYCODE_BUTTON_Z])
      if (isAnalog) {
        zAxisToBottomShoulder(buttons, rawAxes)
        rxryToRightStick(axes, rawAxes)
      } else {
        lowerTriggerButtonsToBottomShoulder(buttons, rawButtons)
        zrzToRightStick(axes, rawAxes)
      }
    }
  }

  private class XboxOneS2016Firmware : GamepadMappings() {
    private var isLeftTriggerActive = false
    private var isRightTriggerActive = false

    override val buttonsLength: Int get() = CanonicalButton.COUNT - 1

    override fun reset(rawAxes: FloatArray, rawButtons: FloatArray) {
      isLeftTriggerActive = false
      isRightTriggerActive = false
    }

    override fun map(axes: FloatArray, buttons: FloatArray, rawAxes: FloatArray, rawButtons: FloatArray) {
      buttons[CanonicalButton.PRIMARY] = rawButtons[KeyEvent.KEYCODE_BUTTON_A]
      buttons[CanonicalButton.SECONDARY] = rawButtons[KeyEvent.KEYCODE_BUTTON_B]
      buttons[CanonicalButton.TERTIARY] = rawButtons[KeyEvent.KEYCODE_BUTTON_C]
      buttons[CanonicalButton.QUATERNARY] = rawButtons[KeyEvent.KEYCODE_BUTTON_X]
      buttons[CanonicalButton.LEFT_SHOULDER] = rawButtons[KeyEvent.KEYCODE_BUTTON_Y]
      buttons[CanonicalButton.RIGHT_SHOULDER] = rawButtons[KeyEvent.KEYCODE_BUTTON_Z]
      buttons[CanonicalButton.BACK_SELECT] = rawButtons[KeyEvent.KEYCODE_BUTTON_L1]
      buttons[CanonicalButton.START] = rawButtons[KeyEvent.KEYCODE_BUTTON_R1]
      buttons[CanonicalButton.LEFT_THUMBSTICK] = rawButtons[KeyEvent.KEYCODE_BUTTON_L2]
      buttons[CanonicalButton.RIGHT_THUMBSTICK] = rawButtons[KeyEvent.KEYCODE_BUTTON_R2]
      if (rawAxes[MotionEvent.AXIS_Z] != 0f) isLeftTriggerActive = true
      if (rawAxes[MotionEvent.AXIS_RZ] != 0f) isRightTriggerActive = true
      buttons[CanonicalButton.LEFT_TRIGGER] = if (isLeftTriggerActive) (rawAxes[MotionEvent.AXIS_Z] + 1) / 2 else 0f
      buttons[CanonicalButton.RIGHT_TRIGGER] = if (isRightTriggerActive) (rawAxes[MotionEvent.AXIS_RZ] + 1) / 2 else 0f
      hatToDpad(buttons, rawAxes)
      xyAxes(axes, rawAxes)
      rxryToRightStick(axes, rawAxes)
    }
  }

  private class XboxSeriesXBluetooth : GamepadMappings() {
    override val buttonsLength: Int get() = CanonicalButton.COUNT + 1

    override fun map(axes: FloatArray, buttons: FloatArray, rawAxes: FloatArray, rawButtons: FloatArray) {
      xyab(buttons, rawButtons)
      triggerButtonsToTopShoulder(buttons, rawButtons)
      thumbsticks(buttons, rawButtons)
      startSelectMeta(buttons, rawButtons)
      hatToDpad(buttons, rawAxes)
      xyAxes(axes, rawAxes)
      zrzToRightStick(axes, rawAxes)
      pedalsToBottomShoulder(buttons, rawAxes)
      buttons[CanonicalButton.COUNT] = rawButtons[KeyEvent.KEYCODE_MEDIA_RECORD]
    }
  }

  private class Dualshock3SixAxis : GamepadMappings() {
    override fun map(axes: FloatArray, buttons: FloatArray, rawAxes: FloatArray, rawButtons: FloatArray) {
      xyab(buttons, rawButtons)
      triggerButtonsToTopShoulder(buttons, rawButtons)
      thumbsticks(buttons, rawButtons)
      startSelectMeta(buttons, rawButtons)
      dpadButtons(buttons, rawButtons)
      xyAxes(axes, rawAxes)
      zrzToRightStick(axes, rawAxes)
      triggerAxesToBottomShoulder(buttons, rawAxes)
    }
  }

  private class Ps4Ps5 : GamepadMappings() {
    override fun reset(rawAxes: FloatArray, rawButtons: FloatArray) {
      rawAxes[MotionEvent.AXIS_RX] = -1f
      rawAxes[MotionEvent.AXIS_RY] = -1f
    }

    override fun map(axes: FloatArray, buttons: FloatArray, rawAxes: FloatArray, rawButtons: FloatArray) {
      buttons[CanonicalButton.PRIMARY] = rawButtons[KeyEvent.KEYCODE_BUTTON_B]
      buttons[CanonicalButton.SECONDARY] = rawButtons[KeyEvent.KEYCODE_BUTTON_C]
      buttons[CanonicalButton.TERTIARY] = rawButtons[KeyEvent.KEYCODE_BUTTON_A]
      buttons[CanonicalButton.QUATERNARY] = rawButtons[KeyEvent.KEYCODE_BUTTON_X]
      buttons[CanonicalButton.LEFT_SHOULDER] = rawButtons[KeyEvent.KEYCODE_BUTTON_Y]
      buttons[CanonicalButton.RIGHT_SHOULDER] = rawButtons[KeyEvent.KEYCODE_BUTTON_Z]
      buttons[CanonicalButton.LEFT_TRIGGER] = 1f - (1f - rawAxes[MotionEvent.AXIS_RX]) / 2f
      buttons[CanonicalButton.RIGHT_TRIGGER] = 1f - (1f - rawAxes[MotionEvent.AXIS_RY]) / 2f
      buttons[CanonicalButton.BACK_SELECT] = rawButtons[KeyEvent.KEYCODE_BUTTON_L2]
      buttons[CanonicalButton.START] = rawButtons[KeyEvent.KEYCODE_BUTTON_R2]
      buttons[CanonicalButton.LEFT_THUMBSTICK] = rawButtons[KeyEvent.KEYCODE_BUTTON_SELECT]
      buttons[CanonicalButton.RIGHT_THUMBSTICK] = rawButtons[KeyEvent.KEYCODE_BUTTON_START]
      buttons[CanonicalButton.META] = rawButtons[KeyEvent.KEYCODE_BUTTON_MODE]
      hatToDpad(buttons, rawAxes)
      xyAxes(axes, rawAxes)
      zrzToRightStick(axes, rawAxes)
    }
  }

  private class SamsungEIGP20 : GamepadMappings() {
    override fun map(axes: FloatArray, buttons: FloatArray, rawAxes: FloatArray, rawButtons: FloatArray) {
      xyab(buttons, rawButtons)
      buttons[CanonicalButton.LEFT_TRIGGER] = rawButtons[KeyEvent.KEYCODE_BUTTON_L1]
      buttons[CanonicalButton.RIGHT_TRIGGER] = rawButtons[KeyEvent.KEYCODE_BUTTON_R1]
      thumbsticks(buttons, rawButtons)
      startSelectMeta(buttons, rawButtons)
      hatToDpad(buttons, rawAxes)
      xyAxes(axes, rawAxes)
      rxryToRightStick(axes, rawAxes)
    }
  }

  private class StadiaController : GamepadMappings() {
    override val buttonsLength: Int get() = CanonicalButton.COUNT + 2

    override fun map(axes: FloatArray, buttons: FloatArray, rawAxes: FloatArray, rawButtons: FloatArray) {
      xyab(buttons, rawButtons)
      triggerButtonsToTopShoulder(buttons, rawButtons)
      pedalsToBottomShoulder(buttons, rawAxes)
      thumbsticks(buttons, rawButtons)
      startSelectMeta(buttons, rawButtons)
      hatToDpad(buttons, rawAxes)
      buttons[CanonicalButton.COUNT] = rawButtons[KeyEvent.KEYCODE_BUTTON_1]
      buttons[CanonicalButton.COUNT + 1] = rawButtons[KeyEvent.KEYCODE_BUTTON_2]
      xyAxes(axes, rawAxes)
      zrzToRightStick(axes, rawAxes)
    }
  }

  private class Unknown(axes: IntArray, private val hasMeta: Boolean) : GamepadMappings() {
    private val extra = mutableListOf<Int>()
    private var rightStickX = preferred(axes, MotionEvent.AXIS_RX, MotionEvent.AXIS_Z)
    private var rightStickY = preferred(axes, MotionEvent.AXIS_RY, MotionEvent.AXIS_RZ)
    private var leftTrigger = -1
    private var rightTrigger = -1
    private val usesHat = MotionEvent.AXIS_HAT_X in axes && MotionEvent.AXIS_HAT_Y in axes
    private val extraAxes: IntArray
    private val extraIndices: IntArray
    override val axesLength: Int

    init {
      if (rightStickX == -1 || rightStickY == -1) {
        if (rightStickX != -1) extra.add(rightStickX)
        if (rightStickY != -1) extra.add(rightStickY)
        rightStickX = -1
        rightStickY = -1
      }
      leftTrigger = preferred(axes, MotionEvent.AXIS_LTRIGGER, MotionEvent.AXIS_BRAKE)
      rightTrigger = preferred(axes, MotionEvent.AXIS_RTRIGGER, MotionEvent.AXIS_GAS, MotionEvent.AXIS_THROTTLE)
      if (leftTrigger == -1 || rightTrigger == -1) {
        if (leftTrigger != -1) extra.add(leftTrigger)
        if (rightTrigger != -1) extra.add(rightTrigger)
        leftTrigger = -1
        rightTrigger = -1
      }
      for (axis in axes) if (axis !in KNOWN_AXES) extra.add(axis)
      var next = if (rightStickX == -1) CanonicalAxis.RIGHT_STICK_X else CanonicalAxis.COUNT
      extraAxes = extra.toIntArray()
      extraIndices = IntArray(extraAxes.size) { next++ }
      axesLength = maxOf(CanonicalAxis.COUNT, next)
    }

    private fun preferred(axes: IntArray, vararg candidates: Int): Int {
      var found = -1
      for (candidate in candidates) {
        if (candidate !in axes) continue
        if (found == -1) found = candidate else extra.add(candidate)
      }
      return found
    }

    override val isStandard: Boolean get() = false
    override val buttonsLength: Int get() = if (hasMeta) CanonicalButton.COUNT else CanonicalButton.COUNT - 1

    override fun map(axes: FloatArray, buttons: FloatArray, rawAxes: FloatArray, rawButtons: FloatArray) {
      xyab(buttons, rawButtons)
      triggerButtonsToTopShoulder(buttons, rawButtons)
      thumbsticks(buttons, rawButtons)
      startSelectMeta(buttons, rawButtons)
      xyAxes(axes, rawAxes)
      if (leftTrigger != -1 && rightTrigger != -1) {
        buttons[CanonicalButton.LEFT_TRIGGER] = rawAxes[leftTrigger]
        buttons[CanonicalButton.RIGHT_TRIGGER] = rawAxes[rightTrigger]
      } else {
        lowerTriggerButtonsToBottomShoulder(buttons, rawButtons)
      }
      if (rightStickX != -1 && rightStickY != -1) {
        axes[CanonicalAxis.RIGHT_STICK_X] = rawAxes[rightStickX]
        axes[CanonicalAxis.RIGHT_STICK_Y] = rawAxes[rightStickY]
      }
      if (usesHat) hatToDpad(buttons, rawAxes) else dpadButtons(buttons, rawButtons)
      for (i in extraAxes.indices) axes[extraIndices[i]] = rawAxes[extraAxes[i]]
    }
  }

  companion object {
    private const val BUTTON_AXIS_DEADZONE = 0.01f
    private val KNOWN_AXES =
      setOf(
        MotionEvent.AXIS_X, MotionEvent.AXIS_Y, MotionEvent.AXIS_RX, MotionEvent.AXIS_Z, MotionEvent.AXIS_RY,
        MotionEvent.AXIS_RZ, MotionEvent.AXIS_LTRIGGER, MotionEvent.AXIS_BRAKE, MotionEvent.AXIS_RTRIGGER,
        MotionEvent.AXIS_GAS, MotionEvent.AXIS_THROTTLE, MotionEvent.AXIS_HAT_X, MotionEvent.AXIS_HAT_Y,
      )

    fun of(device: InputDevice, axes: IntArray, hasMeta: Boolean): GamepadMappings =
      byIds(device.vendorId, device.productId, axes) ?: byName(device.name) ?: Unknown(axes, hasMeta)

    private fun byIds(vendor: Int, product: Int, axes: IntArray): GamepadMappings? =
      when {
        vendor == 0x054c && product in intArrayOf(0x05c4, 0x09cc, 0x0ba0) -> XboxCompatible()
        vendor == 0x054c && product in intArrayOf(0x0ce6, 0x0df2) ->
          if (Build.VERSION.SDK_INT <= Build.VERSION_CODES.R) Ps4Ps5() else XboxCompatible()
        vendor == 0x045e && product == 0x02e0 -> XboxOneS2016Firmware()
        vendor == 0x045e && product == 0x0b13 -> XboxSeriesXBluetooth()
        vendor == 0x0a5c && product == 0x8502 -> SnakebyteIDroidCon(axes)
        vendor == 0x18d1 && product == 0x9400 -> StadiaController()
        else -> null
      }

    private fun byName(name: String): GamepadMappings? =
      when {
        name.startsWith("NVIDIA Corporation NVIDIA Controller") || name == "Microsoft X-Box 360 pad" -> XboxCompatible()
        name == "Sony PLAYSTATION(R)3 Controller" -> Dualshock3SixAxis()
        name == "Samsung Game Pad EI-GP20" -> SamsungEIGP20()
        name == "Amazon Fire Game Controller" -> AmazonFire()
        else -> null
      }

    private fun xyab(buttons: FloatArray, raw: FloatArray) {
      buttons[CanonicalButton.PRIMARY] = raw[KeyEvent.KEYCODE_BUTTON_A]
      buttons[CanonicalButton.SECONDARY] = raw[KeyEvent.KEYCODE_BUTTON_B]
      buttons[CanonicalButton.TERTIARY] = raw[KeyEvent.KEYCODE_BUTTON_X]
      buttons[CanonicalButton.QUATERNARY] = raw[KeyEvent.KEYCODE_BUTTON_Y]
    }

    private fun startSelectMeta(buttons: FloatArray, raw: FloatArray) {
      buttons[CanonicalButton.START] = raw[KeyEvent.KEYCODE_BUTTON_START]
      buttons[CanonicalButton.BACK_SELECT] = raw[KeyEvent.KEYCODE_BUTTON_SELECT]
      buttons[CanonicalButton.META] = raw[KeyEvent.KEYCODE_BUTTON_MODE]
    }

    private fun thumbsticks(buttons: FloatArray, raw: FloatArray) {
      buttons[CanonicalButton.LEFT_THUMBSTICK] = raw[KeyEvent.KEYCODE_BUTTON_THUMBL]
      buttons[CanonicalButton.RIGHT_THUMBSTICK] = raw[KeyEvent.KEYCODE_BUTTON_THUMBR]
    }

    private fun triggerButtonsToTopShoulder(buttons: FloatArray, raw: FloatArray) {
      buttons[CanonicalButton.LEFT_SHOULDER] = raw[KeyEvent.KEYCODE_BUTTON_L1]
      buttons[CanonicalButton.RIGHT_SHOULDER] = raw[KeyEvent.KEYCODE_BUTTON_R1]
    }

    private fun lowerTriggerButtonsToBottomShoulder(buttons: FloatArray, raw: FloatArray) {
      buttons[CanonicalButton.LEFT_TRIGGER] = raw[KeyEvent.KEYCODE_BUTTON_L2]
      buttons[CanonicalButton.RIGHT_TRIGGER] = raw[KeyEvent.KEYCODE_BUTTON_R2]
    }

    private fun dpadButtons(buttons: FloatArray, raw: FloatArray) {
      buttons[CanonicalButton.DPAD_DOWN] = raw[KeyEvent.KEYCODE_DPAD_DOWN]
      buttons[CanonicalButton.DPAD_UP] = raw[KeyEvent.KEYCODE_DPAD_UP]
      buttons[CanonicalButton.DPAD_LEFT] = raw[KeyEvent.KEYCODE_DPAD_LEFT]
      buttons[CanonicalButton.DPAD_RIGHT] = raw[KeyEvent.KEYCODE_DPAD_RIGHT]
    }

    private fun xyAxes(axes: FloatArray, raw: FloatArray) {
      axes[CanonicalAxis.LEFT_STICK_X] = raw[MotionEvent.AXIS_X]
      axes[CanonicalAxis.LEFT_STICK_Y] = raw[MotionEvent.AXIS_Y]
    }

    private fun rxryToRightStick(axes: FloatArray, raw: FloatArray) {
      axes[CanonicalAxis.RIGHT_STICK_X] = raw[MotionEvent.AXIS_RX]
      axes[CanonicalAxis.RIGHT_STICK_Y] = raw[MotionEvent.AXIS_RY]
    }

    private fun zrzToRightStick(axes: FloatArray, raw: FloatArray) {
      axes[CanonicalAxis.RIGHT_STICK_X] = raw[MotionEvent.AXIS_Z]
      axes[CanonicalAxis.RIGHT_STICK_Y] = raw[MotionEvent.AXIS_RZ]
    }

    private fun pedalsToBottomShoulder(buttons: FloatArray, raw: FloatArray) {
      buttons[CanonicalButton.LEFT_TRIGGER] = raw[MotionEvent.AXIS_BRAKE]
      buttons[CanonicalButton.RIGHT_TRIGGER] = raw[MotionEvent.AXIS_GAS]
    }

    private fun triggerAxesToBottomShoulder(buttons: FloatArray, raw: FloatArray) {
      buttons[CanonicalButton.LEFT_TRIGGER] = raw[MotionEvent.AXIS_LTRIGGER]
      buttons[CanonicalButton.RIGHT_TRIGGER] = raw[MotionEvent.AXIS_RTRIGGER]
    }

    private fun zAxisToBottomShoulder(buttons: FloatArray, raw: FloatArray) {
      val z = raw[MotionEvent.AXIS_Z]
      buttons[CanonicalButton.LEFT_TRIGGER] = if (z > BUTTON_AXIS_DEADZONE) z else 0f
      buttons[CanonicalButton.RIGHT_TRIGGER] = if (-z > BUTTON_AXIS_DEADZONE) -z else 0f
    }

    private fun hatToDpad(buttons: FloatArray, raw: FloatArray) {
      val x = raw[MotionEvent.AXIS_HAT_X]
      val y = raw[MotionEvent.AXIS_HAT_Y]
      buttons[CanonicalButton.DPAD_LEFT] = if (x < -0.5f) 1f else 0f
      buttons[CanonicalButton.DPAD_RIGHT] = if (x > 0.5f) 1f else 0f
      buttons[CanonicalButton.DPAD_UP] = if (y < -0.5f) 1f else 0f
      buttons[CanonicalButton.DPAD_DOWN] = if (y > 0.5f) 1f else 0f
    }
  }
}
