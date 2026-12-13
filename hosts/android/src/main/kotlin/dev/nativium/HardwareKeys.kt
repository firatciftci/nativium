package dev.nativium

import android.os.SystemClock
import android.view.InputDevice
import android.view.KeyCharacterMap
import android.view.KeyEvent

internal object HardwareKeys {
  private val CODES =
    mapOf(
      "Escape" to intArrayOf(1, KeyEvent.KEYCODE_ESCAPE),
      "Digit1" to intArrayOf(2, KeyEvent.KEYCODE_1),
      "Digit2" to intArrayOf(3, KeyEvent.KEYCODE_2),
      "Digit3" to intArrayOf(4, KeyEvent.KEYCODE_3),
      "Digit4" to intArrayOf(5, KeyEvent.KEYCODE_4),
      "Digit5" to intArrayOf(6, KeyEvent.KEYCODE_5),
      "Digit6" to intArrayOf(7, KeyEvent.KEYCODE_6),
      "Digit7" to intArrayOf(8, KeyEvent.KEYCODE_7),
      "Digit8" to intArrayOf(9, KeyEvent.KEYCODE_8),
      "Digit9" to intArrayOf(10, KeyEvent.KEYCODE_9),
      "Digit0" to intArrayOf(11, KeyEvent.KEYCODE_0),
      "Minus" to intArrayOf(12, KeyEvent.KEYCODE_MINUS),
      "Equal" to intArrayOf(13, KeyEvent.KEYCODE_EQUALS),
      "Backspace" to intArrayOf(14, KeyEvent.KEYCODE_DEL),
      "Tab" to intArrayOf(15, KeyEvent.KEYCODE_TAB),
      "KeyQ" to intArrayOf(16, KeyEvent.KEYCODE_Q),
      "KeyW" to intArrayOf(17, KeyEvent.KEYCODE_W),
      "KeyE" to intArrayOf(18, KeyEvent.KEYCODE_E),
      "KeyR" to intArrayOf(19, KeyEvent.KEYCODE_R),
      "KeyT" to intArrayOf(20, KeyEvent.KEYCODE_T),
      "KeyY" to intArrayOf(21, KeyEvent.KEYCODE_Y),
      "KeyU" to intArrayOf(22, KeyEvent.KEYCODE_U),
      "KeyI" to intArrayOf(23, KeyEvent.KEYCODE_I),
      "KeyO" to intArrayOf(24, KeyEvent.KEYCODE_O),
      "KeyP" to intArrayOf(25, KeyEvent.KEYCODE_P),
      "BracketLeft" to intArrayOf(26, KeyEvent.KEYCODE_LEFT_BRACKET),
      "BracketRight" to intArrayOf(27, KeyEvent.KEYCODE_RIGHT_BRACKET),
      "Enter" to intArrayOf(28, KeyEvent.KEYCODE_ENTER),
      "ControlLeft" to intArrayOf(29, KeyEvent.KEYCODE_CTRL_LEFT),
      "KeyA" to intArrayOf(30, KeyEvent.KEYCODE_A),
      "KeyS" to intArrayOf(31, KeyEvent.KEYCODE_S),
      "KeyD" to intArrayOf(32, KeyEvent.KEYCODE_D),
      "KeyF" to intArrayOf(33, KeyEvent.KEYCODE_F),
      "KeyG" to intArrayOf(34, KeyEvent.KEYCODE_G),
      "KeyH" to intArrayOf(35, KeyEvent.KEYCODE_H),
      "KeyJ" to intArrayOf(36, KeyEvent.KEYCODE_J),
      "KeyK" to intArrayOf(37, KeyEvent.KEYCODE_K),
      "KeyL" to intArrayOf(38, KeyEvent.KEYCODE_L),
      "Semicolon" to intArrayOf(39, KeyEvent.KEYCODE_SEMICOLON),
      "Quote" to intArrayOf(40, KeyEvent.KEYCODE_APOSTROPHE),
      "Backquote" to intArrayOf(41, KeyEvent.KEYCODE_GRAVE),
      "ShiftLeft" to intArrayOf(42, KeyEvent.KEYCODE_SHIFT_LEFT),
      "Backslash" to intArrayOf(43, KeyEvent.KEYCODE_BACKSLASH),
      "KeyZ" to intArrayOf(44, KeyEvent.KEYCODE_Z),
      "KeyX" to intArrayOf(45, KeyEvent.KEYCODE_X),
      "KeyC" to intArrayOf(46, KeyEvent.KEYCODE_C),
      "KeyV" to intArrayOf(47, KeyEvent.KEYCODE_V),
      "KeyB" to intArrayOf(48, KeyEvent.KEYCODE_B),
      "KeyN" to intArrayOf(49, KeyEvent.KEYCODE_N),
      "KeyM" to intArrayOf(50, KeyEvent.KEYCODE_M),
      "Comma" to intArrayOf(51, KeyEvent.KEYCODE_COMMA),
      "Period" to intArrayOf(52, KeyEvent.KEYCODE_PERIOD),
      "Slash" to intArrayOf(53, KeyEvent.KEYCODE_SLASH),
      "ShiftRight" to intArrayOf(54, KeyEvent.KEYCODE_SHIFT_RIGHT),
      "NumpadMultiply" to intArrayOf(55, KeyEvent.KEYCODE_NUMPAD_MULTIPLY),
      "AltLeft" to intArrayOf(56, KeyEvent.KEYCODE_ALT_LEFT),
      "Space" to intArrayOf(57, KeyEvent.KEYCODE_SPACE),
      "CapsLock" to intArrayOf(58, KeyEvent.KEYCODE_CAPS_LOCK),
      "F1" to intArrayOf(59, KeyEvent.KEYCODE_F1),
      "F2" to intArrayOf(60, KeyEvent.KEYCODE_F2),
      "F3" to intArrayOf(61, KeyEvent.KEYCODE_F3),
      "F4" to intArrayOf(62, KeyEvent.KEYCODE_F4),
      "F5" to intArrayOf(63, KeyEvent.KEYCODE_F5),
      "F6" to intArrayOf(64, KeyEvent.KEYCODE_F6),
      "F7" to intArrayOf(65, KeyEvent.KEYCODE_F7),
      "F8" to intArrayOf(66, KeyEvent.KEYCODE_F8),
      "F9" to intArrayOf(67, KeyEvent.KEYCODE_F9),
      "F10" to intArrayOf(68, KeyEvent.KEYCODE_F10),
      "NumLock" to intArrayOf(69, KeyEvent.KEYCODE_NUM_LOCK),
      "ScrollLock" to intArrayOf(70, KeyEvent.KEYCODE_SCROLL_LOCK),
      "Numpad7" to intArrayOf(71, KeyEvent.KEYCODE_NUMPAD_7),
      "Numpad8" to intArrayOf(72, KeyEvent.KEYCODE_NUMPAD_8),
      "Numpad9" to intArrayOf(73, KeyEvent.KEYCODE_NUMPAD_9),
      "NumpadSubtract" to intArrayOf(74, KeyEvent.KEYCODE_NUMPAD_SUBTRACT),
      "Numpad4" to intArrayOf(75, KeyEvent.KEYCODE_NUMPAD_4),
      "Numpad5" to intArrayOf(76, KeyEvent.KEYCODE_NUMPAD_5),
      "Numpad6" to intArrayOf(77, KeyEvent.KEYCODE_NUMPAD_6),
      "NumpadAdd" to intArrayOf(78, KeyEvent.KEYCODE_NUMPAD_ADD),
      "Numpad1" to intArrayOf(79, KeyEvent.KEYCODE_NUMPAD_1),
      "Numpad2" to intArrayOf(80, KeyEvent.KEYCODE_NUMPAD_2),
      "Numpad3" to intArrayOf(81, KeyEvent.KEYCODE_NUMPAD_3),
      "Numpad0" to intArrayOf(82, KeyEvent.KEYCODE_NUMPAD_0),
      "NumpadDecimal" to intArrayOf(83, KeyEvent.KEYCODE_NUMPAD_DOT),
      "F11" to intArrayOf(87, KeyEvent.KEYCODE_F11),
      "F12" to intArrayOf(88, KeyEvent.KEYCODE_F12),
      "NumpadEnter" to intArrayOf(96, KeyEvent.KEYCODE_NUMPAD_ENTER),
      "ControlRight" to intArrayOf(97, KeyEvent.KEYCODE_CTRL_RIGHT),
      "NumpadDivide" to intArrayOf(98, KeyEvent.KEYCODE_NUMPAD_DIVIDE),
      "AltRight" to intArrayOf(100, KeyEvent.KEYCODE_ALT_RIGHT),
      "Home" to intArrayOf(102, KeyEvent.KEYCODE_MOVE_HOME),
      "ArrowUp" to intArrayOf(103, KeyEvent.KEYCODE_DPAD_UP),
      "PageUp" to intArrayOf(104, KeyEvent.KEYCODE_PAGE_UP),
      "ArrowLeft" to intArrayOf(105, KeyEvent.KEYCODE_DPAD_LEFT),
      "ArrowRight" to intArrayOf(106, KeyEvent.KEYCODE_DPAD_RIGHT),
      "End" to intArrayOf(107, KeyEvent.KEYCODE_MOVE_END),
      "ArrowDown" to intArrayOf(108, KeyEvent.KEYCODE_DPAD_DOWN),
      "PageDown" to intArrayOf(109, KeyEvent.KEYCODE_PAGE_DOWN),
      "Insert" to intArrayOf(110, KeyEvent.KEYCODE_INSERT),
      "Delete" to intArrayOf(111, KeyEvent.KEYCODE_FORWARD_DEL),
      "MetaLeft" to intArrayOf(125, KeyEvent.KEYCODE_META_LEFT),
      "MetaRight" to intArrayOf(126, KeyEvent.KEYCODE_META_RIGHT),
    )

  private val SCANS = CODES.entries.associate { (code, keys) -> keys[0] to code }

  private val NAMED =
    mapOf(
      KeyEvent.KEYCODE_ENTER to "Enter",
      KeyEvent.KEYCODE_NUMPAD_ENTER to "Enter",
      KeyEvent.KEYCODE_TAB to "Tab",
      KeyEvent.KEYCODE_DEL to "Backspace",
      KeyEvent.KEYCODE_FORWARD_DEL to "Delete",
      KeyEvent.KEYCODE_ESCAPE to "Escape",
      KeyEvent.KEYCODE_DPAD_UP to "ArrowUp",
      KeyEvent.KEYCODE_DPAD_DOWN to "ArrowDown",
      KeyEvent.KEYCODE_DPAD_LEFT to "ArrowLeft",
      KeyEvent.KEYCODE_DPAD_RIGHT to "ArrowRight",
      KeyEvent.KEYCODE_MOVE_HOME to "Home",
      KeyEvent.KEYCODE_MOVE_END to "End",
      KeyEvent.KEYCODE_PAGE_UP to "PageUp",
      KeyEvent.KEYCODE_PAGE_DOWN to "PageDown",
      KeyEvent.KEYCODE_INSERT to "Insert",
      KeyEvent.KEYCODE_SHIFT_LEFT to "Shift",
      KeyEvent.KEYCODE_SHIFT_RIGHT to "Shift",
      KeyEvent.KEYCODE_CTRL_LEFT to "Control",
      KeyEvent.KEYCODE_CTRL_RIGHT to "Control",
      KeyEvent.KEYCODE_ALT_LEFT to "Alt",
      KeyEvent.KEYCODE_ALT_RIGHT to "Alt",
      KeyEvent.KEYCODE_META_LEFT to "Meta",
      KeyEvent.KEYCODE_META_RIGHT to "Meta",
      KeyEvent.KEYCODE_CAPS_LOCK to "CapsLock",
      KeyEvent.KEYCODE_NUM_LOCK to "NumLock",
      KeyEvent.KEYCODE_SCROLL_LOCK to "ScrollLock",
      KeyEvent.KEYCODE_BREAK to "Pause",
      KeyEvent.KEYCODE_SYSRQ to "PrintScreen",
      KeyEvent.KEYCODE_FUNCTION to "Fn",
    )

  private val MODIFIERS =
    arrayOf(
      KeyEvent.META_SHIFT_ON,
      KeyEvent.META_CTRL_ON,
      KeyEvent.META_ALT_ON,
      KeyEvent.META_META_ON,
      KeyEvent.META_CAPS_LOCK_ON,
      KeyEvent.META_NUM_LOCK_ON,
      KeyEvent.META_SCROLL_LOCK_ON,
    )

  private val HELD =
    mapOf(
      "ShiftLeft" to (KeyEvent.META_SHIFT_ON or KeyEvent.META_SHIFT_LEFT_ON),
      "ShiftRight" to (KeyEvent.META_SHIFT_ON or KeyEvent.META_SHIFT_RIGHT_ON),
      "ControlLeft" to (KeyEvent.META_CTRL_ON or KeyEvent.META_CTRL_LEFT_ON),
      "ControlRight" to (KeyEvent.META_CTRL_ON or KeyEvent.META_CTRL_RIGHT_ON),
      "AltLeft" to (KeyEvent.META_ALT_ON or KeyEvent.META_ALT_LEFT_ON),
      "AltRight" to (KeyEvent.META_ALT_ON or KeyEvent.META_ALT_RIGHT_ON),
      "MetaLeft" to (KeyEvent.META_META_ON or KeyEvent.META_META_LEFT_ON),
      "MetaRight" to (KeyEvent.META_META_ON or KeyEvent.META_META_RIGHT_ON),
    )

  fun code(event: KeyEvent): String = SCANS[event.scanCode] ?: ""

  fun key(event: KeyEvent): String {
    NAMED[event.keyCode]?.let { return it }
    if (event.keyCode in KeyEvent.KEYCODE_F1..KeyEvent.KEYCODE_F12) return "F${event.keyCode - KeyEvent.KEYCODE_F1 + 1}"
    val typing = KeyEvent.META_SHIFT_MASK or KeyEvent.META_CAPS_LOCK_ON or KeyEvent.META_NUM_LOCK_ON
    val character = event.getUnicodeChar(event.metaState and typing)
    return when {
      character and KeyCharacterMap.COMBINING_ACCENT != 0 -> "Dead"
      character > 0 -> String(Character.toChars(character))
      else -> "Unidentified"
    }
  }

  fun modifiers(event: KeyEvent): Int {
    var bits = 0
    for ((index, flag) in MODIFIERS.withIndex()) if (event.metaState and flag != 0) bits = bits or (1 shl index)
    return bits
  }

  fun stroke(spec: String, isHeld: Boolean): List<KeyEvent> {
    val codes = spec.split("+")
    val time = SystemClock.uptimeMillis()
    var meta = 0
    val events = mutableListOf<KeyEvent>()
    fun add(code: String, action: Int, repeat: Int = 0) {
      val (scan, keyCode) = CODES[code]?.let { it[0] to it[1] } ?: throw IllegalArgumentException("no key for $code")
      events += KeyEvent(time, time, action, keyCode, repeat, meta, KeyCharacterMap.VIRTUAL_KEYBOARD, scan, 0, InputDevice.SOURCE_KEYBOARD)
    }
    for (code in codes.dropLast(1)) {
      meta = meta or (HELD[code] ?: 0)
      add(code, KeyEvent.ACTION_DOWN)
    }
    add(codes.last(), KeyEvent.ACTION_DOWN)
    if (isHeld) for (repeat in 1..3) add(codes.last(), KeyEvent.ACTION_DOWN, repeat)
    add(codes.last(), KeyEvent.ACTION_UP)
    for (code in codes.dropLast(1).reversed()) {
      meta = meta and (HELD[code] ?: 0).inv()
      add(code, KeyEvent.ACTION_UP)
    }
    return events
  }
}
