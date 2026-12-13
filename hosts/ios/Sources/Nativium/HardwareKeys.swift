import UIKit

@MainActor
enum HardwareKeys {
  static let codes: Dictionary<Int, String> = {
    var map: Dictionary<Int, String> = [
      0x27: "Digit0", 0x28: "Enter", 0x29: "Escape", 0x2A: "Backspace", 0x2B: "Tab", 0x2C: "Space", 0x2D: "Minus",
      0x2E: "Equal", 0x2F: "BracketLeft", 0x30: "BracketRight", 0x31: "Backslash", 0x33: "Semicolon", 0x34: "Quote",
      0x35: "Backquote", 0x36: "Comma", 0x37: "Period", 0x38: "Slash", 0x39: "CapsLock", 0x46: "PrintScreen",
      0x47: "ScrollLock", 0x48: "Pause", 0x49: "Insert", 0x4A: "Home", 0x4B: "PageUp", 0x4C: "Delete", 0x4D: "End",
      0x4E: "PageDown", 0x4F: "ArrowRight", 0x50: "ArrowLeft", 0x51: "ArrowDown", 0x52: "ArrowUp", 0x53: "NumLock",
      0x54: "NumpadDivide", 0x55: "NumpadMultiply", 0x56: "NumpadSubtract", 0x57: "NumpadAdd", 0x58: "NumpadEnter",
      0x62: "Numpad0", 0x63: "NumpadDecimal", 0x64: "IntlBackslash", 0x65: "ContextMenu", 0x67: "NumpadEqual",
      0xE0: "ControlLeft", 0xE1: "ShiftLeft", 0xE2: "AltLeft", 0xE3: "MetaLeft", 0xE4: "ControlRight",
      0xE5: "ShiftRight", 0xE6: "AltRight", 0xE7: "MetaRight",
    ]
    for (index, letter) in "ABCDEFGHIJKLMNOPQRSTUVWXYZ".enumerated() { map[0x04 + index] = "Key\(letter)" }
    for digit in 1...9 {
      map[0x1D + digit] = "Digit\(digit)"
      map[0x58 + digit] = "Numpad\(digit)"
    }
    for index in 1...12 { map[0x39 + index] = "F\(index)" }
    for index in 13...24 { map[0x5B + index] = "F\(index)" }
    return map
  }()

  static let held: Dictionary<String, Int32> = [
    "ShiftLeft": 1, "ShiftRight": 1, "ControlLeft": 2, "ControlRight": 2, "AltLeft": 4, "AltRight": 4, "MetaLeft": 8,
    "MetaRight": 8,
  ]

  private static let named: Dictionary<String, String> = [
    "Enter": "Enter", "NumpadEnter": "Enter", "Escape": "Escape", "Backspace": "Backspace", "Tab": "Tab",
    "CapsLock": "CapsLock", "PrintScreen": "PrintScreen", "ScrollLock": "ScrollLock", "Pause": "Pause",
    "Insert": "Insert", "Home": "Home", "PageUp": "PageUp", "Delete": "Delete", "End": "End", "PageDown": "PageDown",
    "ArrowRight": "ArrowRight", "ArrowLeft": "ArrowLeft", "ArrowDown": "ArrowDown", "ArrowUp": "ArrowUp",
    "NumLock": "Clear", "ContextMenu": "ContextMenu", "ControlLeft": "Control", "ControlRight": "Control",
    "ShiftLeft": "Shift", "ShiftRight": "Shift", "AltLeft": "Alt", "AltRight": "Alt", "MetaLeft": "Meta",
    "MetaRight": "Meta",
  ]

  private static let typed: Dictionary<String, (String, String)> = [
    "Digit1": ("1", "!"), "Digit2": ("2", "@"), "Digit3": ("3", "#"), "Digit4": ("4", "$"), "Digit5": ("5", "%"),
    "Digit6": ("6", "^"), "Digit7": ("7", "&"), "Digit8": ("8", "*"), "Digit9": ("9", "("), "Digit0": ("0", ")"),
    "Minus": ("-", "_"), "Equal": ("=", "+"), "BracketLeft": ("[", "{"), "BracketRight": ("]", "}"),
    "Backslash": ("\\", "|"), "Semicolon": (";", ":"), "Quote": ("'", "\""), "Backquote": ("`", "~"),
    "Comma": (",", "<"), "Period": (".", ">"), "Slash": ("/", "?"), "Space": (" ", " "),
    "NumpadDivide": ("/", "/"), "NumpadMultiply": ("*", "*"), "NumpadSubtract": ("-", "-"),
    "NumpadAdd": ("+", "+"), "NumpadDecimal": (".", "."), "NumpadEqual": ("=", "="),
  ]

  private static func namedKey(_ code: String) -> String? {
    named[code] ?? (code.hasPrefix("F") && Int(code.dropFirst()) != nil ? code : nil)
  }

  static func bits(_ flags: UIKeyModifierFlags) -> Int32 {
    let pairs: Array<(UIKeyModifierFlags, Int32)> = [
      (.shift, 1), (.control, 2), (.alternate, 4), (.command, 8), (.alphaShift, 16),
    ]
    var bits: Int32 = 0
    for (flag, bit) in pairs where flags.contains(flag) { bits |= bit }
    return bits
  }

  static func event(_ key: UIKey) -> (code: String, key: String, modifiers: Int32) {
    let code = codes[key.keyCode.rawValue] ?? ""
    let text = key.modifierFlags.contains(.control) ? key.charactersIgnoringModifiers : key.characters
    return (code, namedKey(code) ?? (text.isEmpty ? "Dead" : text), bits(key.modifierFlags))
  }

  static func typedKey(_ code: String, isShift: Bool) -> String {
    if let name = namedKey(code) { return name }
    if code.hasPrefix("Key") {
      let letter = String(code.dropFirst(3))
      return isShift ? letter : letter.lowercased()
    }
    if code.hasPrefix("Numpad"), let digit = Int(code.dropFirst(6)) { return String(digit) }
    guard let pair = typed[code] else { return "Unidentified" }
    return isShift ? pair.1 : pair.0
  }
}

extension UIView {
  func unroutedPresses(_ presses: Set<UIPress>, down: Bool, isComposing: Bool) -> Set<UIPress> {
    var view = superview
    while let current = view {
      if let root = current as? NativiumView {
        return isComposing ? presses : presses.filter { !root.routeKey($0, down: down) }
      }
      view = current.superview
    }
    return presses
  }
}
