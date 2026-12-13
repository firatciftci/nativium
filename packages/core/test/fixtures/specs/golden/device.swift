// Generated from device.native.ts by Nativium. Edits are overwritten.

import Foundation
import Nativium

enum ImpactStyle: String, NativeEnum {
  case light = "light"
  case medium = "medium"
  case heavy = "heavy"
}

struct DeviceTickDetail: Sendable, Equatable {
  var count: Int

  init(count: Int) {
    self.count = count
  }
}

extension DeviceTickDetail: NativeRecord {
  init(reading r: inout NativeReader) throws {
    self.count = try r.int()
  }

  func write(to w: inout NativeWriter) throws {
    try w.int(self.count)
  }
}

enum DeviceObservable: Sendable {
  case tick
}

/// The device's model, haptics, and battery.
@MainActor
protocol DeviceSpec: NativeModule {
  /// Plays one haptic impact.
  func haptic(style: ImpactStyle) throws
  /// The device's model name.
  func model() throws -> String
  /// The battery level, from 0 to 1.
  @concurrent func battery() async throws -> Double
  func observe(_ member: DeviceObservable, active: Bool)
}

extension DeviceSpec {
  static var nativeName: String { "Device" }

  static var nativeHash: String { "402cc1d24cd78180" }

  func nativeSlots() -> [NativeSlot] {
    [
    .sync { a in
      let p0 = try a.enumeration(0, ImpactStyle.self)
      try self.haptic(style: p0)
      return .void
    },
    .sync { a in
      return .string(try self.model())
    },
    .async { a in
      return {
        return .number(try await self.battery())
      }
    },
    .event { active, _ in self.observe(.tick, active: active) },
    ]
  }

  func observe(_ member: DeviceObservable, active: Bool) {}

  /// Fires once a second while something listens.
  func emitTick(_ detail: DeviceTickDetail) {
    var w = nativeWriter()
    do {
      try detail.write(to: &w)
    } catch {
      nativeFailed(error)
      return
    }
    nativeEmit(3, w)
  }
}
