// Generated from device.native.ts by Nativium. Edits are overwritten.

import Foundation

struct OrientationReading: Sendable, Equatable {
  var type: String
  var angle: Double

  init(type: String, angle: Double) {
    self.type = type
    self.angle = angle
  }
}

extension OrientationReading: NativeRecord {
  init(reading r: inout NativeReader) throws {
    self.type = try r.string()
    self.angle = try r.f64()
  }

  func write(to w: inout NativeWriter) throws {
    w.string(self.type)
    w.f64(self.angle)
  }
}

struct BatteryReading: Sendable, Equatable {
  var charging: Bool
  var chargingTime: Double
  var dischargingTime: Double
  var level: Double

  init(charging: Bool, chargingTime: Double, dischargingTime: Double, level: Double) {
    self.charging = charging
    self.chargingTime = chargingTime
    self.dischargingTime = dischargingTime
    self.level = level
  }
}

extension BatteryReading: NativeRecord {
  init(reading r: inout NativeReader) throws {
    self.charging = try r.bool()
    self.chargingTime = try r.f64()
    self.dischargingTime = try r.f64()
    self.level = try r.f64()
  }

  func write(to w: inout NativeWriter) throws {
    w.bool(self.charging)
    w.f64(self.chargingTime)
    w.f64(self.dischargingTime)
    w.f64(self.level)
  }
}

struct NetworkReading: Sendable, Equatable {
  var type: String
  var rtt: Double
  var downlink: Double
  var downlinkMax: Double
  var saveData: Bool

  init(type: String, rtt: Double, downlink: Double, downlinkMax: Double, saveData: Bool) {
    self.type = type
    self.rtt = rtt
    self.downlink = downlink
    self.downlinkMax = downlinkMax
    self.saveData = saveData
  }
}

extension NetworkReading: NativeRecord {
  init(reading r: inout NativeReader) throws {
    self.type = try r.string()
    self.rtt = try r.f64()
    self.downlink = try r.f64()
    self.downlinkMax = try r.f64()
    self.saveData = try r.bool()
  }

  func write(to w: inout NativeWriter) throws {
    w.string(self.type)
    w.f64(self.rtt)
    w.f64(self.downlink)
    w.f64(self.downlinkMax)
    w.bool(self.saveData)
  }
}

enum SnDeviceObservable: Sendable {
  case batteryChanged
  case networkChanged
}

@MainActor
protocol SnDeviceSpec: NativeModule {
  func vibrate(pattern: [Double]) throws
  func keepAwake(isAwake: Bool) throws
  func fullscreen(isActive: Bool, hasNavigation: Bool) throws
  func pictureInPicture() throws -> Bool
  func orientation() throws -> OrientationReading
  @concurrent func lockOrientation(type: String) async throws
  func unlockOrientation() throws
  func battery() throws -> BatteryReading
  func network() throws -> NetworkReading
  func setBadge(count: Double?) throws
  func observe(_ member: SnDeviceObservable, active: Bool)
}

extension SnDeviceSpec {
  static var nativeName: String { "sn.device" }

  static var nativeHash: String { "ca92f18f5b04e725" }

  func nativeSlots() -> [NativeSlot] {
    [
    .sync { a in
      var r = a.reader
      let p0 = try r.array { (r: inout NativeReader) throws in try r.f64() }
      try self.vibrate(pattern: p0)
      return .void
    },
    .sync { a in
      let p0 = try a.bool(0)
      try self.keepAwake(isAwake: p0)
      return .void
    },
    .sync { a in
      let p0 = try a.bool(0)
      let p1 = try a.bool(1)
      try self.fullscreen(isActive: p0, hasNavigation: p1)
      return .void
    },
    .sync { a in
      return .bool(try self.pictureInPicture())
    },
    .sync { a in
      let value = try self.orientation()
      var w = self.nativeWriter()
      try value.write(to: &w)
      return .bytes(w.bytes)
    },
    .async { a in
      let p0 = try a.string(1)
      return {
        try await self.lockOrientation(type: p0)
        return .void
      }
    },
    .sync { a in
      try self.unlockOrientation()
      return .void
    },
    .sync { a in
      let value = try self.battery()
      var w = self.nativeWriter()
      try value.write(to: &w)
      return .bytes(w.bytes)
    },
    .sync { a in
      let value = try self.network()
      var w = self.nativeWriter()
      try value.write(to: &w)
      return .bytes(w.bytes)
    },
    .sync { a in
      var r = a.reader
      let p0 = try r.optional { (r: inout NativeReader) throws in try r.f64() }
      try self.setBadge(count: p0)
      return .void
    },
    .event { active, _ in self.observe(.batteryChanged, active: active) },
    .event { active, _ in self.observe(.networkChanged, active: active) },
    ]
  }

  func observe(_ member: SnDeviceObservable, active: Bool) {}

  func emitBatteryChanged(_ detail: BatteryReading) {
    var w = nativeWriter()
    do {
      try detail.write(to: &w)
    } catch {
      nativeFailed(error)
      return
    }
    nativeEmit(10, w)
  }

  func emitNetworkChanged(_ detail: NetworkReading) {
    var w = nativeWriter()
    do {
      try detail.write(to: &w)
    } catch {
      nativeFailed(error)
      return
    }
    nativeEmit(11, w)
  }
}
