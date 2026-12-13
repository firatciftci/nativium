// Generated from gamepad.native.ts by Nativium. Edits are overwritten.

import Foundation

enum GamepadVibration: String, NativeEnum {
  case none = "none"
  case dualRumble = "dual-rumble"
  case triggerRumble = "trigger-rumble"
}

struct GamepadButtonState: Sendable, Equatable {
  var value: Double
  var pressed: Bool

  init(value: Double, pressed: Bool) {
    self.value = value
    self.pressed = pressed
  }
}

extension GamepadButtonState: NativeRecord {
  init(reading r: inout NativeReader) throws {
    self.value = try r.f64()
    self.pressed = try r.bool()
  }

  func write(to w: inout NativeWriter) throws {
    w.f64(self.value)
    w.bool(self.pressed)
  }
}

struct GamepadState: Sendable, Equatable {
  var index: Int
  var id: String
  var isStandard: Bool
  var axes: [Double]
  var buttons: [GamepadButtonState]
  var vibration: GamepadVibration

  init(index: Int, id: String, isStandard: Bool, axes: [Double], buttons: [GamepadButtonState], vibration: GamepadVibration) {
    self.index = index
    self.id = id
    self.isStandard = isStandard
    self.axes = axes
    self.buttons = buttons
    self.vibration = vibration
  }
}

extension GamepadState: NativeRecord {
  init(reading r: inout NativeReader) throws {
    self.index = try r.int()
    self.id = try r.string()
    self.isStandard = try r.bool()
    self.axes = try r.array { (r: inout NativeReader) throws in try r.f64() }
    self.buttons = try r.array { (r: inout NativeReader) throws in try GamepadButtonState(reading: &r) }
    self.vibration = try r.enumeration(GamepadVibration.self)
  }

  func write(to w: inout NativeWriter) throws {
    try w.int(self.index)
    w.string(self.id)
    w.bool(self.isStandard)
    try w.array(self.axes) { (w: inout NativeWriter, x) throws in w.f64(x) }
    try w.array(self.buttons) { (w: inout NativeWriter, x) throws in try x.write(to: &w) }
    w.enumeration(self.vibration)
  }
}

enum SnGamepadObservable: Sendable {
  case changed
}

@MainActor
protocol SnGamepadSpec: NativeModule {
  func activate(isActive: Bool) throws
  func sample() throws -> [GamepadState]
  func vibrate(index: Int, strong: Double, weak: Double, leftTrigger: Double, rightTrigger: Double) throws
  func observe(_ member: SnGamepadObservable, active: Bool)
}

extension SnGamepadSpec {
  static var nativeName: String { "sn.gamepad" }

  static var nativeHash: String { "9d15fd6c6b390ef5" }

  func nativeSlots() -> [NativeSlot] {
    [
    .sync { a in
      let p0 = try a.bool(0)
      try self.activate(isActive: p0)
      return .void
    },
    .sync { a in
      let value = try self.sample()
      var w = self.nativeWriter()
      try w.array(value) { (w: inout NativeWriter, x) throws in try x.write(to: &w) }
      return .bytes(w.bytes)
    },
    .sync { a in
      let p0 = try a.int(0)
      let p1 = try a.number(1)
      let p2 = try a.number(2)
      let p3 = try a.number(3)
      let p4 = try a.number(4)
      try self.vibrate(index: p0, strong: p1, weak: p2, leftTrigger: p3, rightTrigger: p4)
      return .void
    },
    .event { active, _ in self.observe(.changed, active: active) },
    ]
  }

  func observe(_ member: SnGamepadObservable, active: Bool) {}

  func emitChanged(_ detail: Double) {
    var w = nativeWriter()
    w.f64(detail)
    nativeEmit(3, w)
  }
}
