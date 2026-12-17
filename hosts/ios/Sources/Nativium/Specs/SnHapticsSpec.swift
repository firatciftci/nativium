// Generated from haptics.native.ts by Nativium. Edits are overwritten.

import Foundation

enum HapticImpactStyle: String, NativeEnum {
  case light = "light"
  case medium = "medium"
  case heavy = "heavy"
  case soft = "soft"
  case rigid = "rigid"
}

enum HapticNotificationType: String, NativeEnum {
  case success = "success"
  case warning = "warning"
  case error = "error"
}

@MainActor
protocol SnHapticsSpec: NativeModule {
  func impact(style: HapticImpactStyle) throws
  func notification(type: HapticNotificationType) throws
  func selection() throws
}

extension SnHapticsSpec {
  static var nativeName: String { "sn.haptics" }

  static var nativeHash: String { "cac555a4cce7f767" }

  func nativeSlots() -> [NativeSlot] {
    [
    .sync { a in
      let p0 = try a.enumeration(0, HapticImpactStyle.self)
      try self.impact(style: p0)
      return .void
    },
    .sync { a in
      let p0 = try a.enumeration(0, HapticNotificationType.self)
      try self.notification(type: p0)
      return .void
    },
    .sync { a in
      try self.selection()
      return .void
    },
    ]
  }
}
