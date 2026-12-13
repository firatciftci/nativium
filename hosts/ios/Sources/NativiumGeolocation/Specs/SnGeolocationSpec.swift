// Generated from geolocation.native.ts by Nativium. Edits are overwritten.

import Foundation
import Nativium

enum GeolocationHostPermission: String, NativeEnum {
  case geolocation = "geolocation"
}

enum GeolocationHostPermissionState: String, NativeEnum {
  case granted = "granted"
  case denied = "denied"
  case prompt = "prompt"
}

struct GeolocationReading: Sendable, Equatable {
  var latitude: Double
  var longitude: Double
  var altitude: Double?
  var accuracy: Double
  var altitudeAccuracy: Double?
  var heading: Double?
  var speed: Double?
  var timestamp: Double

  init(latitude: Double, longitude: Double, altitude: Double? = nil, accuracy: Double, altitudeAccuracy: Double? = nil, heading: Double? = nil, speed: Double? = nil, timestamp: Double) {
    self.latitude = latitude
    self.longitude = longitude
    self.altitude = altitude
    self.accuracy = accuracy
    self.altitudeAccuracy = altitudeAccuracy
    self.heading = heading
    self.speed = speed
    self.timestamp = timestamp
  }
}

extension GeolocationReading: NativeRecord {
  init(reading r: inout NativeReader) throws {
    self.latitude = try r.f64()
    self.longitude = try r.f64()
    self.altitude = try r.optional { (r: inout NativeReader) throws in try r.f64() }
    self.accuracy = try r.f64()
    self.altitudeAccuracy = try r.optional { (r: inout NativeReader) throws in try r.f64() }
    self.heading = try r.optional { (r: inout NativeReader) throws in try r.f64() }
    self.speed = try r.optional { (r: inout NativeReader) throws in try r.f64() }
    self.timestamp = try r.f64()
  }

  func write(to w: inout NativeWriter) throws {
    w.f64(self.latitude)
    w.f64(self.longitude)
    try w.optional(self.altitude) { (w: inout NativeWriter, x) throws in w.f64(x) }
    w.f64(self.accuracy)
    try w.optional(self.altitudeAccuracy) { (w: inout NativeWriter, x) throws in w.f64(x) }
    try w.optional(self.heading) { (w: inout NativeWriter, x) throws in w.f64(x) }
    try w.optional(self.speed) { (w: inout NativeWriter, x) throws in w.f64(x) }
    w.f64(self.timestamp)
  }
}

struct GeolocationFailure: Sendable, Equatable {
  var isDenied: Bool
  var message: String

  init(isDenied: Bool, message: String) {
    self.isDenied = isDenied
    self.message = message
  }
}

extension GeolocationFailure: NativeRecord {
  init(reading r: inout NativeReader) throws {
    self.isDenied = try r.bool()
    self.message = try r.string()
  }

  func write(to w: inout NativeWriter) throws {
    w.bool(self.isDenied)
    w.string(self.message)
  }
}

enum SnGeolocationObservable: Sendable {
  case positioned
  case failed
}

@MainActor
protocol SnGeolocationSpec: NativeModule {
  func start(isHighAccuracy: Bool) throws
  func stop() throws
  /// The current state of one of the spec's permissions.
  @concurrent func permissionState(name: GeolocationHostPermission) async throws -> GeolocationHostPermissionState
  /// Asks the user for one of the spec's permissions and returns the new state.
  @concurrent func requestPermission(name: GeolocationHostPermission) async throws -> GeolocationHostPermissionState
  func observe(_ member: SnGeolocationObservable, active: Bool)
}

extension SnGeolocationSpec {
  static var nativeName: String { "sn.geolocation" }

  static var nativeHash: String { "5b5d4339aac25d15" }

  func nativeSlots() -> [NativeSlot] {
    [
    .sync { a in
      let p0 = try a.bool(0)
      try self.start(isHighAccuracy: p0)
      return .void
    },
    .sync { a in
      try self.stop()
      return .void
    },
    .event { active, _ in self.observe(.positioned, active: active) },
    .event { active, _ in self.observe(.failed, active: active) },
    .async { a in
      let p0 = try a.enumeration(1, GeolocationHostPermission.self)
      return {
        return .number(Double(try await self.permissionState(name: p0).nativeIndex))
      }
    },
    .async { a in
      let p0 = try a.enumeration(1, GeolocationHostPermission.self)
      return {
        return .number(Double(try await self.requestPermission(name: p0).nativeIndex))
      }
    },
    ]
  }

  func observe(_ member: SnGeolocationObservable, active: Bool) {}

  func emitPositioned(_ detail: GeolocationReading) {
    var w = nativeWriter()
    do {
      try detail.write(to: &w)
    } catch {
      nativeFailed(error)
      return
    }
    nativeEmit(2, w)
  }

  func emitFailed(_ detail: GeolocationFailure) {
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
