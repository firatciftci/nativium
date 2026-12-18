package dev.nativium

import android.content.Context
import android.hardware.input.InputManager
import android.os.Build
import android.os.CombinedVibration
import android.os.Handler
import android.os.Looper
import android.os.VibrationEffect
import android.os.VibratorManager
import android.view.InputDevice
import android.view.InputEvent
import android.view.KeyEvent
import android.view.MotionEvent
import kotlin.math.roundToInt

internal class GamepadDevice(val index: Int, device: InputDevice) {
  val id: Int = device.id
  val name: String = device.name
  val vendorId: Int = device.vendorId
  val productId: Int = device.productId
  private val axisIds: IntArray =
    device.motionRanges.filter { it.source and InputDevice.SOURCE_CLASS_JOYSTICK != 0 }.map { it.axis }.toIntArray()
  val mappings: GamepadMappings =
    GamepadMappings.of(device, axisIds, device.hasKeys(KeyEvent.KEYCODE_BUTTON_MODE)[0])
  val axes = FloatArray(mappings.axesLength)
  val buttons = FloatArray(CanonicalButton.COUNT + 2)
  private val rawButtons = FloatArray(MAX_RAW)
  private val rawAxes = FloatArray(MAX_RAW)
  private val vibrators: VibratorManager? =
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      val manager = device.vibratorManager
      val ids = manager.vibratorIds
      if (ids.size >= 2 && manager.getVibrator(ids[0]).hasAmplitudeControl() && manager.getVibrator(ids[1]).hasAmplitudeControl()) manager else null
    } else {
      null
    }
  val hasDualRumble: Boolean get() = vibrators != null

  val isStandard: Boolean
    get() {
      if (mappings.isStandard) return true
      val key = (vendorId shl 16) or productId
      val since = ASSESSED[key]
      return if (since != null) Build.VERSION.SDK_INT >= since else key in XINPUT
    }

  fun map() = mappings.map(axes, buttons, rawAxes, rawButtons)

  fun clear() {
    axes.fill(0f)
    rawAxes.fill(0f)
    buttons.fill(0f)
    rawButtons.fill(0f)
    mappings.reset(rawAxes, rawButtons)
  }

  fun key(event: KeyEvent): Boolean {
    var code = event.keyCode
    val scan = event.scanCode
    if (code == KeyEvent.KEYCODE_UNKNOWN && scan in MIN_TRIGGER_HAPPY..MAX_TRIGGER_HAPPY) code = KeyEvent.KEYCODE_BUTTON_1 + scan - MIN_TRIGGER_HAPPY
    if (code >= MAX_RAW) return true
    when (event.action) {
      KeyEvent.ACTION_DOWN -> rawButtons[code] = 1f
      KeyEvent.ACTION_UP -> rawButtons[code] = 0f
    }
    return true
  }

  fun motion(event: MotionEvent): Boolean {
    if (event.actionMasked == MotionEvent.ACTION_CANCEL) {
      rawAxes.fill(0f)
      mappings.reset(rawAxes, rawButtons)
      return true
    }
    for (axis in axisIds) if (axis < MAX_RAW) rawAxes[axis] = event.getAxisValue(axis)
    return true
  }

  fun vibrate(strong: Double, weak: Double) {
    val manager = vibrators ?: return
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return
    val strongAmplitude = amplitude(strong)
    val weakAmplitude = amplitude(weak)
    if (strongAmplitude == 0 && weakAmplitude == 0) {
      manager.cancel()
      return
    }
    val effect = CombinedVibration.startParallel()
    val ids = manager.vibratorIds
    if (strongAmplitude > 0) effect.addVibrator(ids[0], VibrationEffect.createOneShot(VIBRATION_MILLIS, strongAmplitude))
    if (weakAmplitude > 0) effect.addVibrator(ids[1], VibrationEffect.createOneShot(VIBRATION_MILLIS, weakAmplitude))
    manager.vibrate(effect.combine())
  }

  private fun amplitude(magnitude: Double): Int = (magnitude.coerceIn(0.0, 1.0) * 255).roundToInt()

  private companion object {
    const val MAX_RAW = 256
    const val MIN_TRIGGER_HAPPY = 0x2c0
    const val MAX_TRIGGER_HAPPY = 0x2cf
    const val VIBRATION_MILLIS = 5000L
    val ASSESSED =
      mapOf(
        0x18d19400 to Build.VERSION_CODES.O,
        0x045e02a1 to Build.VERSION_CODES.R,
        0x045e02dd to Build.VERSION_CODES.R,
        0x045e02ea to Build.VERSION_CODES.Q,
        0x045e02fd to Build.VERSION_CODES.R,
        0x045e0b12 to Build.VERSION_CODES.R,
        0x045e0b13 to Build.VERSION_CODES.Q,
        0x045e0b20 to Build.VERSION_CODES.Q,
        0x045e0b21 to Build.VERSION_CODES.Q,
        0x045e0b22 to Build.VERSION_CODES.Q,
        0x057e2009 to Build.VERSION_CODES.R,
      )
    val XINPUT =
      setOf(
      0x045e028e, 0x045e0291, 0x045e02a0, 0x045e02a1, 0x045e02d1, 0x045e02dd, 0x045e02e3, 0x045e02e6,
      0x045e02ea, 0x045e02ff, 0x045e0719, 0x045e0b00, 0x045e0b06, 0x045e0b0a, 0x045e0b12, 0x046dc21d,
      0x046dc21e, 0x046dc21f, 0x046dc242, 0x046dcaa3, 0x05021304, 0x05021305, 0x056e2004, 0x056e2013,
      0x06a3f51a, 0x07384716, 0x07384718, 0x07384726, 0x07384728, 0x07384736, 0x07384738, 0x07384740,
      0x07384758, 0x07384a01, 0x07389871, 0x0738b726, 0x0738b738, 0x0738beef, 0x0738cb02, 0x0738cb03,
      0x0738cb29, 0x0738f738, 0x07ffffff, 0x0e6f0105, 0x0e6f0113, 0x0e6f011f, 0x0e6f0131, 0x0e6f0133,
      0x0e6f0139, 0x0e6f013a, 0x0e6f0146, 0x0e6f0147, 0x0e6f015c, 0x0e6f0161, 0x0e6f0162, 0x0e6f0163,
      0x0e6f0164, 0x0e6f0165, 0x0e6f0201, 0x0e6f0213, 0x0e6f021f, 0x0e6f0246, 0x0e6f0301, 0x0e6f0346,
      0x0e6f0401, 0x0e6f0413, 0x0e6f0501, 0x0e6ff900, 0x0f0d000a, 0x0f0d000c, 0x0f0d000d, 0x0f0d0016,
      0x0f0d001b, 0x0f0d0063, 0x0f0d0067, 0x0f0d0078, 0x10381430, 0x10381431, 0x10381434, 0x11c955f0,
      0x12ab0004, 0x12ab0301, 0x12ab0303, 0x14304748, 0x1430f801, 0x146b0601, 0x15320037, 0x15320a00,
      0x15320a03, 0x15e43f00, 0x15e43f0a, 0x15e43f10, 0x162ebeef, 0x1689fd00, 0x1689fd01, 0x1689fe00,
      0x1949041a, 0x1bad0002, 0x1bad0003, 0x1bad0130, 0x1badf016, 0x1badf018, 0x1badf019, 0x1badf021,
      0x1badf023, 0x1badf025, 0x1badf027, 0x1badf028, 0x1badf02e, 0x1badf030, 0x1badf036, 0x1badf038,
      0x1badf039, 0x1badf03a, 0x1badf03d, 0x1badf03e, 0x1badf03f, 0x1badf042, 0x1badf080, 0x1badf501,
      0x1badf502, 0x1badf503, 0x1badf504, 0x1badf505, 0x1badf506, 0x1badf900, 0x1badf901, 0x1badf903,
      0x1badf904, 0x1badf906, 0x1badfa01, 0x1badfd00, 0x1badfd01, 0x24c65000, 0x24c65300, 0x24c65303,
      0x24c6530a, 0x24c6531a, 0x24c65397, 0x24c6541a, 0x24c6542a, 0x24c6543a, 0x24c65500, 0x24c65501,
      0x24c65502, 0x24c65503, 0x24c65506, 0x24c6550d, 0x24c6550e, 0x24c6551a, 0x24c6561a, 0x24c65b00,
      0x24c65b02, 0x24c65b03, 0x24c65d04, 0x24c6fafe, 0x28de11ff, 0x2dc83106
      )
  }
}

internal object Gamepads {
  private const val SLOTS = 8
  private val devices = arrayOfNulls<GamepadDevice>(SLOTS)
  private val main = Handler(Looper.getMainLooper())
  private var manager: InputManager? = null
  private val owners = HashMap<Any, Boolean>()
  private val changed = Listeners<Unit>()
  private var isActive = false
  private var isPending = false

  private val listener =
    object : InputManager.InputDeviceListener {
      override fun onInputDeviceAdded(deviceId: Int) {
        val device = joystick(deviceId) ?: return
        register(device)
        notifyChanged()
      }

      override fun onInputDeviceRemoved(deviceId: Int) {
        unregister(deviceId)
        notifyChanged()
      }

      override fun onInputDeviceChanged(deviceId: Int) {
        val device = joystick(deviceId) ?: return
        unregister(deviceId)
        register(device)
        notifyChanged()
      }
    }

  fun attach(owner: Any, context: Context) {
    owners.putIfAbsent(owner, false)
    if (manager != null) return
    val found = context.applicationContext.getSystemService(InputManager::class.java) ?: return
    manager = found
    for (id in found.inputDeviceIds) joystick(id)?.let(::register)
    found.registerInputDeviceListener(listener, main)
  }

  fun listen(owner: Any, next: (() -> Unit)?) {
    changed.listen(owner, next?.let { { _: Unit -> it() } })
  }

  fun detach(owner: Any) {
    owners.remove(owner)
    changed.listen(owner, null)
    isActive = owners.containsValue(true)
    if (owners.isNotEmpty()) return
    manager?.unregisterInputDeviceListener(listener)
    manager = null
    devices.fill(null)
  }

  fun activate(owner: Any, active: Boolean) {
    owners[owner] = active
    val wasActive = isActive
    isActive = owners.containsValue(true)
    if (isActive && !wasActive) for (device in devices) device?.clear()
  }

  fun sample(): List<GamepadDevice> {
    isPending = false
    return devices.filterNotNull().onEach { it.map() }
  }

  fun device(index: Int): GamepadDevice? = devices.getOrNull(index)

  fun focusChanged(hasFocus: Boolean) {
    if (!hasFocus) for (device in devices) device?.clear()
  }

  fun dispatchKeyEvent(event: KeyEvent): Boolean {
    if (!isGamepadKey(event) || !isActive) return false
    val device = deviceFor(event) ?: return false
    device.key(event)
    notifyChanged()
    return true
  }

  fun dispatchMotionEvent(event: MotionEvent): Boolean {
    if (event.source and InputDevice.SOURCE_JOYSTICK != InputDevice.SOURCE_JOYSTICK || !isActive) return false
    val device = deviceFor(event) ?: return false
    device.motion(event)
    notifyChanged()
    return true
  }

  private fun notifyChanged() {
    if (changed.isEmpty || isPending) return
    isPending = true
    main.post {
      if (isPending) for (callback in changed.all) callback(Unit)
    }
  }

  private fun deviceFor(event: InputEvent): GamepadDevice? = devices.firstOrNull { it?.id == event.deviceId }

  private fun joystick(deviceId: Int): InputDevice? {
    val device = InputDevice.getDevice(deviceId) ?: return null
    if (device.name == "uinput-fpc") return null
    return if (device.sources and InputDevice.SOURCE_JOYSTICK == InputDevice.SOURCE_JOYSTICK) device else null
  }

  private fun register(device: InputDevice) {
    val index = devices.indexOfFirst { it == null }
    if (index == -1) return
    devices[index] = GamepadDevice(index, device)
  }

  private fun unregister(deviceId: Int) {
    val index = devices.indexOfFirst { it?.id == deviceId }
    if (index != -1) devices[index] = null
  }

  private fun isGamepadKey(event: KeyEvent): Boolean {
    val code = event.keyCode
    if (code in KeyEvent.KEYCODE_DPAD_UP..KeyEvent.KEYCODE_DPAD_RIGHT || code == KeyEvent.KEYCODE_MEDIA_RECORD) return true
    if (code == KeyEvent.KEYCODE_UNKNOWN && event.scanCode in 0x2c0..0x2cf) return true
    return KeyEvent.isGamepadButton(code)
  }
}
